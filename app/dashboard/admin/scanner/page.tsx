'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  Radar, Play, Trash2, Bell, Loader2, Shield, Zap, BarChart3,
  TrendingUp, Target, Skull, DollarSign, ChevronLeft, ChevronRight,
  ArrowUpDown, Search, X, CheckCircle, AlertTriangle, XCircle,
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend,
} from 'recharts';
import { detectPumps, simulateShort } from '@/lib/scanner';

interface ScannerSettings {
  threshold: number;
  days: number;
  margins: number[];
  leverages: number[];
}

interface Progress {
  coinsProcessed: number;
  totalCoins: number;
  currentCoin: string;
  pumpsFound: number;
  tradesSimulated: number;
}

interface Summary {
  totalPumps: number;
  totalTrades: number;
  wins: number;
  losses: number;
  liquidations: number;
  winRate: number;
  avgR: number;
  avgPnl: number;
  liqRate: number;
  netPnl15x10: number;
}

interface LeverageRow {
  leverage: number;
  trades: number;
  wins: number;
  losses: number;
  liquidated: number;
  winRate: number;
  avgPnl: number;
  avgR: number;
  liqRate: number;
}

interface MarginRow {
  margin: number;
  trades: number;
  winRate: number;
  avgPnl: number;
  totalPnl: number;
  liqRate: number;
}

interface CoinRow {
  symbol: string;
  pumps: number;
  trades: number;
  winRate: number;
  totalPnl: number;
  avgPumpPct: number;
  avgHoldTime: number;
}

interface TradeRow {
  id: string;
  symbol: string;
  entry_price: number;
  entry_time: string;
  exit_price: number;
  exit_time: string;
  stop_loss: number;
  take_profit: number;
  pnl_pct: number;
  pnl_usd: number;
  margin_used: number;
  leverage: number;
  result: string;
  r_multiple: number;
  hold_duration_minutes: number;
  pump_event_id: string;
}

interface Alert {
  id: string;
  symbol: string;
  alert_type: string;
  message: string;
  sent_at: string;
}

const ALL_MARGINS = [15, 25, 50];
const ALL_LEVERAGES = [5, 10, 15, 20, 25];

export default function ScannerPage() {
  const router = useRouter();
  const supabase = createClient();
  const cancelledRef = useRef(false);

  const [checking, setChecking] = useState(true);
  const [settings, setSettings] = useState<ScannerSettings>({
    threshold: 15,
    days: 7,
    margins: [15, 25, 50],
    leverages: [5, 10, 15, 20, 25],
  });

  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [runId, setRunId] = useState<string | null>(null);

  const [summary, setSummary] = useState<Summary | null>(null);
  const [byLeverage, setByLeverage] = useState<LeverageRow[]>([]);
  const [byMargin, setByMargin] = useState<MarginRow[]>([]);
  const [topCoins, setTopCoins] = useState<CoinRow[]>([]);
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [resultsLoading, setResultsLoading] = useState(false);

  const [page, setPage] = useState(1);
  const [resultFilter, setResultFilter] = useState('');
  const [leverageFilter, setLeverageFilter] = useState('');
  const [marginFilter, setMarginFilter] = useState('');
  const [coinFilter, setCoinFilter] = useState('');
  const [sortBy, setSortBy] = useState('entry_time');
  const [sortDir, setSortDir] = useState('desc');

  const [alerts, setAlerts] = useState<Alert[]>([]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) { router.replace('/dashboard'); return; }
      supabase.from('profiles').select('is_admin').eq('id', user.id).single().then(({ data }) => {
        if (!data?.is_admin) { router.replace('/dashboard'); return; }
        setChecking(false);
      });
    });
  }, []);

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  const fetchAlerts = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/scanner/alerts', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setAlerts(data);
      }
    } catch (err) {
      console.error('Failed to fetch alerts:', err);
    }
  }, []);

  useEffect(() => { fetchAlerts(); }, [fetchAlerts]);

  function toggleMargin(m: number) {
    setSettings(s => ({
      ...s,
      margins: s.margins.includes(m)
        ? s.margins.filter(v => v !== m)
        : [...s.margins, m].sort((a, b) => a - b),
    }));
  }

  function toggleLeverage(l: number) {
    setSettings(s => ({
      ...s,
      leverages: s.leverages.includes(l)
        ? s.leverages.filter(v => v !== l)
        : [...s.leverages, l].sort((a, b) => a - b),
    }));
  }

  async function fetchActivePerps(): Promise<string[]> {
    // 1. Fetch tickers to get 24h volume for every linear perp
    const tickerRes = await fetch(`/api/admin/scanner/bybit?endpoint=tickers&category=linear`);
    if (!tickerRes.ok) throw new Error(`Failed to fetch tickers: ${tickerRes.status}`);
    const tickerJson = await tickerRes.json();
    if (tickerJson.retCode !== 0) throw new Error(tickerJson.retMsg || 'Bybit tickers error');

    // 2. Filter to volatile USDT perps with >$1M turnover and >3% 24h change
    const tickers = (tickerJson.result?.list || [])
      .filter((t: any) => t.symbol.endsWith('USDT'))
      .map((t: any) => ({
        symbol: t.symbol,
        turnover: parseFloat(t.turnover24h) || 0,
        change: Math.abs(parseFloat(t.price24hPcnt) || 0) * 100,
      }))
      .filter((t: any) => t.turnover > 1000000 && t.change > 3)
      .sort((a: any, b: any) => b.turnover - a.turnover)
      .slice(0, 100);

    return tickers.map((t: any) => t.symbol);
  }

  async function fetchKlines(symbol: string, since: number): Promise<number[][]> {
    const INTERVAL_MS = 300000;
    const allCandles: number[][] = [];
    let start = since;
    const now = Date.now();
    while (start < now) {
      const params = new URLSearchParams({
        endpoint: 'kline',
        category: 'linear',
        symbol,
        interval: '5',
        start: String(start),
        limit: '1000',
      });
      const res = await fetch(`/api/admin/scanner/bybit?${params}`);
      if (!res.ok) break;
      const json = await res.json();
      if (json.retCode !== 0) break;
      const list: string[][] = json.result?.list || [];
      if (list.length === 0) break;
      for (let j = list.length - 1; j >= 0; j--) {
        const k = list[j];
        allCandles.push([Number(k[0]), parseFloat(k[1]), parseFloat(k[2]), parseFloat(k[3]), parseFloat(k[4]), parseFloat(k[5])]);
      }
      start = allCandles[allCandles.length - 1][0] + INTERVAL_MS;
      if (list.length < 1000) break;
      await new Promise(r => setTimeout(r, 50));
    }
    return allCandles;
  }

  async function runBacktest() {
    setIsRunning(true);
    cancelledRef.current = false;
    setProgress({ coinsProcessed: 0, totalCoins: 0, currentCoin: 'Loading symbols...', pumpsFound: 0, tradesSimulated: 0 });
    setSummary(null);

    try {
      const symbols = await fetchActivePerps();
      if (symbols.length === 0) throw new Error('No symbols found');

      const createRes = await fetch('/api/admin/scanner/backtest', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', totalCoins: symbols.length, settings }),
      });
      if (!createRes.ok) throw new Error('Failed to create run');
      const { runId: newRunId } = await createRes.json();
      setRunId(newRunId);

      const threshold = settings.threshold / 100;
      const since = Date.now() - settings.days * 24 * 60 * 60 * 1000;
      let totalPumpsFound = 0;
      let totalTradesSim = 0;
      let processed = 0;

      const CONCURRENCY = 5;

      async function processCoin(symbol: string) {
        if (cancelledRef.current) return;
        try {
          const candles = await fetchKlines(symbol, since);
          if (candles.length < 100) return;

          const pumps = detectPumps(candles, threshold);
          if (pumps.length === 0) return;
          totalPumpsFound += pumps.length;

          const results: any[] = [];
          for (const pump of pumps) {
            const pumpTrades: any[] = [];
            for (const margin of settings.margins) {
              for (const lev of settings.leverages) {
                const trade = simulateShort(candles, pump, margin, lev);
                if (trade) {
                  totalTradesSim++;
                  pumpTrades.push(trade);
                }
              }
            }
            results.push({ pump, trades: pumpTrades });
          }

          const saveRes = await fetch('/api/admin/scanner/save', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ runId: newRunId, symbol, results }),
          });
          if (!saveRes.ok) {
            const saveErr = await saveRes.text();
            console.error(`Save failed for ${symbol}: ${saveRes.status}`, saveErr);
          }
        } catch (err) {
          console.error(`Error processing ${symbol}:`, err);
        } finally {
          processed++;
          setProgress({
            coinsProcessed: processed,
            totalCoins: symbols.length,
            currentCoin: symbol,
            pumpsFound: totalPumpsFound,
            tradesSimulated: totalTradesSim,
          });
        }
      }

      // Process coins with concurrency pool
      let idx = 0;
      async function worker() {
        while (idx < symbols.length && !cancelledRef.current) {
          const i = idx++;
          await processCoin(symbols[i]);
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, () => worker()));

      await fetch('/api/admin/scanner/backtest', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete', runId: newRunId }),
      });

      console.log('Backtest complete, fetching results for runId:', newRunId);
      await fetchResults(newRunId);
    } catch (err) {
      console.error('Backtest error:', err);
    } finally {
      setIsRunning(false);
    }
  }

  async function fetchResults(id: string, p = 1) {
    setResultsLoading(true);
    try {
      const params = new URLSearchParams({
        runId: id,
        page: String(p),
        ...(resultFilter && { result: resultFilter }),
        ...(leverageFilter && { leverage: leverageFilter }),
        ...(marginFilter && { margin: marginFilter }),
        ...(coinFilter && { coin: coinFilter }),
        sortBy,
        sortDir,
      });
      const res = await fetch(`/api/admin/scanner/results?${params}`);
      if (!res.ok) {
        console.error('Results fetch failed:', res.status, await res.text());
        return;
      }
      const data = await res.json();
      console.log('Results received:', { trades: data.trades?.length, pumps: data.summary?.totalPumps, totalTrades: data.summary?.totalTrades });
      setSummary(data.summary);
      setByLeverage(data.byLeverage);
      setByMargin(data.byMargin);
      setTopCoins(data.topCoins);
      setTrades(data.trades);
      setTotalFiltered(data.totalFiltered);
      setTotalPages(data.totalPages);
      setPage(data.page);
    } finally {
      setResultsLoading(false);
    }
  }

  useEffect(() => {
    if (runId) fetchResults(runId, page);
  }, [resultFilter, leverageFilter, marginFilter, coinFilter, sortBy, sortDir]);

  async function clearResults() {
    if (!runId) return;
    await fetch('/api/admin/scanner/backtest', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', runId }),
    });
    setSummary(null);
    setTrades([]);
    setByLeverage([]);
    setByMargin([]);
    setTopCoins([]);
    setRunId(null);
    setProgress(null);
  }

  async function testAlert() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    await supabase.from('notifications').insert({
      user_id: user.id,
      title: 'Scanner Test Alert',
      message: 'Your pump-short scanner alert system is working. You will receive alerts here when pumps are detected.',
      type: 'info',
      link: '/dashboard/admin/scanner',
    });
    playAlertSound();
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Scanner Test Alert', {
        body: 'Alert system is working.',
      });
    }
    flashTitle('ALERT TEST');
  }

  function playAlertSound() {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.frequency.value = 880;
      oscillator.type = 'sine';
      gain.gain.value = 0.3;
      oscillator.start();
      setTimeout(() => { oscillator.stop(); ctx.close(); }, 200);
    } catch {}
  }

  function flashTitle(message: string, duration: number = 10000) {
    const originalTitle = document.title;
    const interval = setInterval(() => {
      document.title = document.title === originalTitle ? `🚨 ${message}` : originalTitle;
    }, 1000);
    setTimeout(() => { clearInterval(interval); document.title = originalTitle; }, duration);
  }

  function handleSort(col: string) {
    if (sortBy === col) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  }

  function getVerdict() {
    if (!summary || !byLeverage.length) return null;
    const best = byLeverage
      .filter(l => l.liqRate < 15)
      .sort((a, b) => b.winRate - a.winRate)[0];

    const bestMargin = byMargin
      .sort((a, b) => b.totalPnl - a.totalPnl)[0];

    if (summary.winRate > 55 && best) {
      return {
        verdict: 'Strategy is viable',
        color: 'text-signal-green',
        bg: 'border-signal-green/30',
        bestLeverage: best.leverage,
        bestMargin: bestMargin?.margin || 15,
        expectedPnl: best.avgPnl,
        safe: true,
      };
    } else if (summary.winRate >= 45) {
      return {
        verdict: 'Marginal — needs refinement',
        color: 'text-amber-400',
        bg: 'border-amber-400/30',
        bestLeverage: best?.leverage || byLeverage[0]?.leverage,
        bestMargin: bestMargin?.margin || 15,
        expectedPnl: best?.avgPnl || summary.avgPnl,
        safe: false,
      };
    } else {
      return {
        verdict: "Strategy doesn't work at this threshold",
        color: 'text-signal-red',
        bg: 'border-signal-red/30',
        bestLeverage: null,
        bestMargin: null,
        expectedPnl: summary.avgPnl,
        safe: false,
      };
    }
  }

  if (checking) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="animate-spin text-accent" size={24} />
      </div>
    );
  }

  const verdict = summary ? getVerdict() : null;
  const progressPct = progress && progress.totalCoins > 0
    ? (progress.coinsProcessed / progress.totalCoins) * 100
    : 0;

  const bestLeverageIdx = byLeverage.length > 0
    ? byLeverage.reduce((best, row, i) => (row.winRate > byLeverage[best].winRate && row.liqRate < 10) ? i : best, 0)
    : -1;

  return (
    <div className="space-y-6 max-w-7xl">
      {/* Header */}
      <div>
        <div className="flex items-center gap-3 mb-1">
          <Radar size={22} className="text-accent" strokeWidth={1.7} />
          <h1 className="text-xl font-bold text-text">Pump-Short Scanner</h1>
        </div>
        <p className="text-sm text-text-muted">
          Backtest your short-the-pump strategy across all Bybit USDT perpetuals.
        </p>
      </div>

      {/* Control Panel */}
      <div className="bg-bg-surface border border-border rounded-xl p-5 space-y-5">
        <h2 className="font-semibold text-sm text-text">Settings</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="text-xs text-text-muted block mb-1.5">Min pump % to detect</label>
            <div className="relative">
              <input
                type="number"
                value={settings.threshold}
                onChange={e => setSettings(s => ({ ...s, threshold: Number(e.target.value) }))}
                className="form-input pr-8"
                disabled={isRunning}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text-muted">%</span>
            </div>
          </div>
          <div>
            <label className="text-xs text-text-muted block mb-1.5">Days of history to scan</label>
            <input
              type="number"
              value={settings.days}
              onChange={e => setSettings(s => ({ ...s, days: Number(e.target.value) }))}
              className="form-input"
              disabled={isRunning}
            />
          </div>
          <div>
            <label className="text-xs text-text-muted block mb-1.5">Margin levels</label>
            <div className="flex gap-2">
              {ALL_MARGINS.map(m => (
                <button
                  key={m}
                  onClick={() => toggleMargin(m)}
                  disabled={isRunning}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    settings.margins.includes(m)
                      ? 'bg-accent/15 text-accent border-accent/40'
                      : 'bg-bg border-border text-text-muted hover:border-border-strong'
                  }`}
                >
                  ${m}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-xs text-text-muted block mb-1.5">Leverage levels</label>
            <div className="flex gap-1.5 flex-wrap">
              {ALL_LEVERAGES.map(l => (
                <button
                  key={l}
                  onClick={() => toggleLeverage(l)}
                  disabled={isRunning}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    settings.leverages.includes(l)
                      ? 'bg-accent/15 text-accent border-accent/40'
                      : 'bg-bg border-border text-text-muted hover:border-border-strong'
                  }`}
                >
                  {l}×
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex gap-3 pt-2">
          <button
            onClick={runBacktest}
            disabled={isRunning || settings.margins.length === 0 || settings.leverages.length === 0}
            className="btn-primary gap-2 text-sm"
          >
            {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {isRunning ? 'Running...' : 'Run Backtest'}
          </button>
          <button onClick={clearResults} disabled={isRunning || !runId} className="btn-secondary gap-2 text-sm">
            <Trash2 size={14} />
            Clear Results
          </button>
          <button onClick={testAlert} disabled={isRunning} className="btn-secondary gap-2 text-sm">
            <Bell size={14} />
            Test Alert
          </button>
        </div>
      </div>

      {/* Progress */}
      {isRunning && progress && (
        <div className="bg-bg-surface border border-border rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm text-text">Scanning...</h2>
            <button
              onClick={() => { cancelledRef.current = true; }}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              Cancel
            </button>
          </div>
          <div className="w-full h-2 bg-border rounded-full overflow-hidden">
            <div
              className="h-full bg-accent rounded-full transition-all duration-500 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <p className="text-sm text-text-muted">
            Scanning {progress.currentCoin ? <span className="text-accent">{progress.currentCoin}</span> : ''}... ({progress.coinsProcessed} of {progress.totalCoins} coins)
          </p>
          <p className="text-xs text-text-muted">
            Pumps found: <span className="text-text">{progress.pumpsFound}</span>
            {' | '}
            Trades simulated: <span className="text-text">{progress.tradesSimulated}</span>
          </p>
        </div>
      )}

      {/* Results */}
      {resultsLoading && !summary && (
        <div className="flex items-center justify-center h-32">
          <Loader2 className="animate-spin text-accent" size={24} />
        </div>
      )}

      {summary && (
        <div className="space-y-6">
          {/* Verdict */}
          {verdict && (
            <div className={`bg-bg-surface border-2 ${verdict.bg} rounded-xl p-6`}>
              <div className="flex items-center gap-3 mb-3">
                {verdict.safe ? (
                  <CheckCircle size={28} className="text-signal-green" />
                ) : verdict.color === 'text-amber-400' ? (
                  <AlertTriangle size={28} className="text-amber-400" />
                ) : (
                  <XCircle size={28} className="text-signal-red" />
                )}
                <h2 className={`text-2xl font-bold ${verdict.color}`}>{verdict.verdict}</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                {verdict.bestLeverage && (
                  <div>
                    <span className="text-text-muted">Best leverage:</span>{' '}
                    <span className="text-text font-semibold">{verdict.bestLeverage}×</span>
                  </div>
                )}
                {verdict.bestMargin && (
                  <div>
                    <span className="text-text-muted">Best margin:</span>{' '}
                    <span className="text-text font-semibold">${verdict.bestMargin}</span>
                  </div>
                )}
                <div>
                  <span className="text-text-muted">Avg P&L per trade:</span>{' '}
                  <span className={`font-semibold ${verdict.expectedPnl >= 0 ? 'text-signal-green' : 'text-signal-red'}`}>
                    {verdict.expectedPnl >= 0 ? '+' : ''}{verdict.expectedPnl.toFixed(2)}%
                  </span>
                </div>
                <div>
                  <span className={`font-semibold ${verdict.safe ? 'text-signal-green' : 'text-signal-red'}`}>
                    {verdict.safe ? 'Safe to trade' : 'Do not trade'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Summary Stats */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <StatCard icon={Zap} iconColor="text-accent" label="Pumps Detected" value={summary.totalPumps} />
            <StatCard icon={BarChart3} iconColor="text-text-muted" label="Trades Simulated" value={summary.totalTrades} />
            <StatCard
              icon={TrendingUp}
              iconColor={summary.winRate > 50 ? 'text-signal-green' : 'text-signal-red'}
              label="Win Rate"
              value={`${summary.winRate.toFixed(1)}%`}
              valueColor={summary.winRate > 50 ? 'text-signal-green' : 'text-signal-red'}
            />
            <StatCard icon={Target} iconColor="text-accent" label="Avg R-Multiple" value={summary.avgR.toFixed(2)} />
            <StatCard
              icon={Skull}
              iconColor="text-signal-red"
              label="Liquidation Rate"
              value={`${summary.liqRate.toFixed(1)}%`}
              valueColor="text-signal-red"
            />
            <StatCard
              icon={DollarSign}
              iconColor={summary.netPnl15x10 >= 0 ? 'text-signal-green' : 'text-signal-red'}
              label="Net P&L ($15, 10×)"
              value={`$${summary.netPnl15x10.toFixed(2)}`}
              valueColor={summary.netPnl15x10 >= 0 ? 'text-signal-green' : 'text-signal-red'}
            />
          </div>

          {/* Results by Leverage — Chart */}
          {byLeverage.length > 0 && (
            <div className="bg-bg-surface border border-border rounded-xl p-5 space-y-4">
              <h2 className="font-semibold text-sm text-text">Results by Leverage</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byLeverage} layout="vertical" margin={{ left: 20, right: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1F1F23" />
                    <XAxis type="number" domain={[0, 100]} stroke="#71717A" tick={{ fontSize: 12 }} />
                    <YAxis type="category" dataKey="leverage" stroke="#71717A" tick={{ fontSize: 12 }} tickFormatter={v => `${v}×`} width={40} />
                    <Tooltip
                      contentStyle={{ background: '#111113', border: '1px solid #1F1F23', borderRadius: 8, fontSize: 12 }}
                      labelFormatter={v => `${v}× Leverage`}
                    />
                    <Legend />
                    <Bar dataKey="winRate" name="Win Rate %" fill="#22C55E" radius={[0, 4, 4, 0]} />
                    <Bar dataKey="liqRate" name="Liq Rate %" fill="#EF4444" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Leverage Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-text-muted border-b border-border">
                      <th className="pb-2 pr-4">Leverage</th>
                      <th className="pb-2 pr-4">Trades</th>
                      <th className="pb-2 pr-4">Wins</th>
                      <th className="pb-2 pr-4">Losses</th>
                      <th className="pb-2 pr-4">Liquidated</th>
                      <th className="pb-2 pr-4">Win Rate</th>
                      <th className="pb-2 pr-4">Avg P&L</th>
                      <th className="pb-2 pr-4">Avg R</th>
                      <th className="pb-2">Liq Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byLeverage.map((row, i) => (
                      <tr
                        key={row.leverage}
                        className={`border-b border-border/50 ${
                          i === bestLeverageIdx ? 'border-l-2 border-l-accent' : ''
                        }`}
                      >
                        <td className="py-2.5 pr-4 font-medium text-text">{row.leverage}×</td>
                        <td className="py-2.5 pr-4 text-text">{row.trades}</td>
                        <td className="py-2.5 pr-4 text-signal-green">{row.wins}</td>
                        <td className="py-2.5 pr-4 text-signal-red">{row.losses}</td>
                        <td className="py-2.5 pr-4 text-signal-red font-semibold">{row.liquidated}</td>
                        <td className={`py-2.5 pr-4 font-medium ${row.winRate > 50 ? 'text-signal-green' : 'text-signal-red'}`}>
                          {row.winRate.toFixed(1)}%
                        </td>
                        <td className={`py-2.5 pr-4 ${row.avgPnl >= 0 ? 'text-signal-green' : 'text-signal-red'}`}>
                          {row.avgPnl >= 0 ? '+' : ''}{row.avgPnl.toFixed(2)}%
                        </td>
                        <td className="py-2.5 pr-4 text-text">{row.avgR.toFixed(2)}</td>
                        <td className="py-2.5 text-signal-red">{row.liqRate.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Results by Margin */}
          {byMargin.length > 0 && (
            <div className="bg-bg-surface border border-border rounded-xl p-5">
              <h2 className="font-semibold text-sm text-text mb-4">Results by Margin</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-text-muted border-b border-border">
                      <th className="pb-2 pr-4">Margin</th>
                      <th className="pb-2 pr-4">Trades</th>
                      <th className="pb-2 pr-4">Win Rate</th>
                      <th className="pb-2 pr-4">Avg P&L</th>
                      <th className="pb-2 pr-4">Total P&L</th>
                      <th className="pb-2">Liq Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byMargin.map(row => (
                      <tr key={row.margin} className="border-b border-border/50">
                        <td className="py-2.5 pr-4 font-medium text-text">${row.margin}</td>
                        <td className="py-2.5 pr-4 text-text">{row.trades}</td>
                        <td className={`py-2.5 pr-4 font-medium ${row.winRate > 50 ? 'text-signal-green' : 'text-signal-red'}`}>
                          {row.winRate.toFixed(1)}%
                        </td>
                        <td className={`py-2.5 pr-4 ${row.avgPnl >= 0 ? 'text-signal-green' : 'text-signal-red'}`}>
                          {row.avgPnl >= 0 ? '+' : ''}{row.avgPnl.toFixed(2)}%
                        </td>
                        <td className={`py-2.5 pr-4 font-semibold ${row.totalPnl >= 0 ? 'text-signal-green' : 'text-signal-red'}`}>
                          ${row.totalPnl.toFixed(2)}
                        </td>
                        <td className="py-2.5 text-signal-red">{row.liqRate.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Top Coins */}
          {topCoins.length > 0 && (
            <div className="bg-bg-surface border border-border rounded-xl p-5">
              <h2 className="font-semibold text-sm text-text mb-4">Top Performing Coins</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-text-muted border-b border-border">
                      <th className="pb-2 pr-4">Coin</th>
                      <th className="pb-2 pr-4">Pumps</th>
                      <th className="pb-2 pr-4">Trades</th>
                      <th className="pb-2 pr-4">Win Rate</th>
                      <th className="pb-2 pr-4">Total P&L ($15/10×)</th>
                      <th className="pb-2 pr-4">Avg Pump %</th>
                      <th className="pb-2">Avg Hold Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topCoins.map(row => (
                      <tr
                        key={row.symbol}
                        onClick={() => { setCoinFilter(row.symbol); setPage(1); }}
                        className="border-b border-border/50 cursor-pointer hover:bg-bg-elevated transition-colors"
                      >
                        <td className="py-2.5 pr-4 font-medium text-accent">{row.symbol}</td>
                        <td className="py-2.5 pr-4 text-text">{row.pumps}</td>
                        <td className="py-2.5 pr-4 text-text">{row.trades}</td>
                        <td className={`py-2.5 pr-4 font-medium ${row.winRate > 50 ? 'text-signal-green' : 'text-signal-red'}`}>
                          {row.winRate.toFixed(1)}%
                        </td>
                        <td className={`py-2.5 pr-4 font-semibold ${row.totalPnl >= 0 ? 'text-signal-green' : 'text-signal-red'}`}>
                          ${row.totalPnl.toFixed(2)}
                        </td>
                        <td className="py-2.5 pr-4 text-text">{row.avgPumpPct.toFixed(1)}%</td>
                        <td className="py-2.5 text-text">{Math.round(row.avgHoldTime)}m</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* All Trades */}
          <div className="bg-bg-surface border border-border rounded-xl p-5 space-y-4">
            <h2 className="font-semibold text-sm text-text">All Trades</h2>

            {/* Filters */}
            <div className="flex flex-wrap gap-3">
              <select
                value={resultFilter}
                onChange={e => { setResultFilter(e.target.value); setPage(1); }}
                className="form-input w-auto text-xs"
              >
                <option value="">All Results</option>
                <option value="win">Wins</option>
                <option value="loss">Losses</option>
                <option value="liquidated">Liquidated</option>
              </select>
              <select
                value={leverageFilter}
                onChange={e => { setLeverageFilter(e.target.value); setPage(1); }}
                className="form-input w-auto text-xs"
              >
                <option value="">All Leverage</option>
                {ALL_LEVERAGES.map(l => <option key={l} value={l}>{l}×</option>)}
              </select>
              <select
                value={marginFilter}
                onChange={e => { setMarginFilter(e.target.value); setPage(1); }}
                className="form-input w-auto text-xs"
              >
                <option value="">All Margin</option>
                {ALL_MARGINS.map(m => <option key={m} value={m}>${m}</option>)}
              </select>
              {coinFilter && (
                <button
                  onClick={() => { setCoinFilter(''); setPage(1); }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-accent/15 text-accent border border-accent/40"
                >
                  {coinFilter} <X size={12} />
                </button>
              )}
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-text-muted border-b border-border">
                    <th className="pb-2 pr-3">Time</th>
                    <th className="pb-2 pr-3">Coin</th>
                    <th className="pb-2 pr-3">Entry</th>
                    <th className="pb-2 pr-3">Stop</th>
                    <th className="pb-2 pr-3">TP</th>
                    <th className="pb-2 pr-3">Exit</th>
                    <th className="pb-2 pr-3 cursor-pointer" onClick={() => handleSort('pnl_usd')}>
                      <span className="flex items-center gap-1">P&L $ <ArrowUpDown size={10} /></span>
                    </th>
                    <th className="pb-2 pr-3 cursor-pointer" onClick={() => handleSort('pnl_pct')}>
                      <span className="flex items-center gap-1">P&L % <ArrowUpDown size={10} /></span>
                    </th>
                    <th className="pb-2 pr-3 cursor-pointer" onClick={() => handleSort('r_multiple')}>
                      <span className="flex items-center gap-1">R <ArrowUpDown size={10} /></span>
                    </th>
                    <th className="pb-2 pr-3">Lev</th>
                    <th className="pb-2 pr-3">Margin</th>
                    <th className="pb-2 pr-3">Result</th>
                    <th className="pb-2 cursor-pointer" onClick={() => handleSort('hold_duration_minutes')}>
                      <span className="flex items-center gap-1">Hold <ArrowUpDown size={10} /></span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map(t => (
                    <tr key={t.id} className="border-b border-border/30 hover:bg-bg-elevated/50 transition-colors">
                      <td className="py-2 pr-3 text-text-muted whitespace-nowrap">
                        {new Date(t.entry_time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}{' '}
                        {new Date(t.entry_time).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="py-2 pr-3 font-medium text-accent">{t.symbol}</td>
                      <td className="py-2 pr-3 text-text tabular">{Number(t.entry_price).toPrecision(5)}</td>
                      <td className="py-2 pr-3 text-signal-red tabular">{Number(t.stop_loss).toPrecision(5)}</td>
                      <td className="py-2 pr-3 text-signal-green tabular">{Number(t.take_profit).toPrecision(5)}</td>
                      <td className="py-2 pr-3 text-text tabular">{Number(t.exit_price).toPrecision(5)}</td>
                      <td className={`py-2 pr-3 font-medium tabular ${Number(t.pnl_usd) >= 0 ? 'text-signal-green' : 'text-signal-red'}`}>
                        {Number(t.pnl_usd) >= 0 ? '+' : ''}${Number(t.pnl_usd).toFixed(2)}
                      </td>
                      <td className={`py-2 pr-3 tabular ${Number(t.pnl_pct) >= 0 ? 'text-signal-green' : 'text-signal-red'}`}>
                        {Number(t.pnl_pct) >= 0 ? '+' : ''}{Number(t.pnl_pct).toFixed(2)}%
                      </td>
                      <td className="py-2 pr-3 text-text tabular">{Number(t.r_multiple).toFixed(2)}</td>
                      <td className="py-2 pr-3 text-text">{t.leverage}×</td>
                      <td className="py-2 pr-3 text-text">${Number(t.margin_used)}</td>
                      <td className="py-2 pr-3">
                        {t.result === 'win' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-signal-green/15 text-signal-green">
                            Win
                          </span>
                        )}
                        {t.result === 'loss' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-signal-red/15 text-signal-red">
                            Loss
                          </span>
                        )}
                        {t.result === 'liquidated' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-signal-red/20 text-signal-red">
                            <Skull size={10} /> Liq
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-text-muted">{Math.round(Number(t.hold_duration_minutes))}m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-text-muted">
                  {totalFiltered} trades · Page {page} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => { if (page > 1 && runId) { setPage(page - 1); fetchResults(runId, page - 1); } }}
                    disabled={page <= 1}
                    className="p-1.5 rounded-md border border-border text-text-muted hover:text-text disabled:opacity-30"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    onClick={() => { if (page < totalPages && runId) { setPage(page + 1); fetchResults(runId, page + 1); } }}
                    disabled={page >= totalPages}
                    className="p-1.5 rounded-md border border-border text-text-muted hover:text-text disabled:opacity-30"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Live Scanner Placeholder */}
      <div className="bg-bg-surface border border-border rounded-xl p-6">
        <div className="flex items-center gap-3 mb-2">
          <h2 className="font-semibold text-sm text-text">Real-Time Scanner</h2>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-accent/15 text-accent">
            Coming Soon
          </span>
        </div>
        <p className="text-sm text-text-muted mb-4">
          Phase 2 will add live WebSocket scanning with instant alerts when pumps are detected in real-time.
        </p>
        <button disabled className="btn-primary gap-2 text-sm opacity-50 cursor-not-allowed">
          <Play size={14} />
          Start Live Scanner
        </button>
      </div>

      {/* Notifications / Alerts */}
      <div className="bg-bg-surface border border-border rounded-xl p-5">
        <h2 className="font-semibold text-sm text-text mb-4">Recent Alerts</h2>
        {alerts.length === 0 ? (
          <p className="text-sm text-text-muted">No alerts yet. Run a backtest or use the Test Alert button.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-text-muted border-b border-border">
                  <th className="pb-2 pr-4">Time</th>
                  <th className="pb-2 pr-4">Coin</th>
                  <th className="pb-2 pr-4">Alert Type</th>
                  <th className="pb-2">Message</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map(a => (
                  <tr key={a.id} className="border-b border-border/50">
                    <td className="py-2 pr-4 text-text-muted whitespace-nowrap">
                      {new Date(a.sent_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-2 pr-4 font-medium text-accent">{a.symbol}</td>
                    <td className="py-2 pr-4 text-text">{a.alert_type}</td>
                    <td className="py-2 text-text-muted">{a.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  iconColor,
  label,
  value,
  valueColor = 'text-text',
}: {
  icon: any;
  iconColor: string;
  label: string;
  value: string | number;
  valueColor?: string;
}) {
  return (
    <div className="bg-bg-surface border border-border rounded-xl p-5">
      <div className="flex items-center gap-2 mb-2">
        <Icon size={15} className={iconColor} strokeWidth={1.7} />
        <span className="text-xs text-text-muted">{label}</span>
      </div>
      <p className={`text-2xl font-bold ${valueColor}`}>{value}</p>
    </div>
  );
}
