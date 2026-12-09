import { NextRequest, NextResponse } from 'next/server';
import { createClient as createServerClient } from '@/lib/supabase/server';
import { createClient } from '@supabase/supabase-js';

export async function GET(req: NextRequest) {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: profile } = await supabase
    .from('profiles')
    .select('is_admin')
    .eq('id', user.id)
    .single();
  if (!profile?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const runId = searchParams.get('runId');
  if (!runId) return NextResponse.json({ error: 'runId required' }, { status: 400 });

  const fetchAll = searchParams.get('all') === 'true';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
  const limit = 50;
  const resultFilter = searchParams.get('result') || '';
  const leverageFilter = searchParams.get('leverage') || '';
  const marginFilter = searchParams.get('margin') || '';
  const coinFilter = searchParams.get('coin') || '';
  const sortBy = searchParams.get('sortBy') || 'entry_time';
  const sortDir = searchParams.get('sortDir') || 'desc';

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data: run } = await supabaseAdmin
    .from('scanner_runs')
    .select('*')
    .eq('id', runId)
    .single();

  const { data: allTrades } = await supabaseAdmin
    .from('scanner_trades')
    .select('*')
    .eq('run_id', runId);

  const { data: allPumps } = await supabaseAdmin
    .from('pump_events')
    .select('*')
    .eq('run_id', runId);

  const trades = allTrades || [];
  const pumps = allPumps || [];

  const totalTrades = trades.length;
  const wins = trades.filter(t => t.result === 'win').length;
  const losses = trades.filter(t => t.result === 'loss').length;
  const liquidations = trades.filter(t => t.result === 'liquidated').length;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const avgR = totalTrades > 0 ? trades.reduce((s, t) => s + (Number(t.r_multiple) || 0), 0) / totalTrades : 0;
  const avgPnl = totalTrades > 0 ? trades.reduce((s, t) => s + (Number(t.pnl_pct) || 0), 0) / totalTrades : 0;
  const liqRate = totalTrades > 0 ? (liquidations / totalTrades) * 100 : 0;

  const refMargin = run?.settings?.margins?.[0] ?? 15;
  const refLeverage = run?.settings?.leverages?.[0] ?? 10;
  const ref15x10 = trades.filter(t => Number(t.margin_used) === refMargin && t.leverage === refLeverage);
  const netPnl15x10 = ref15x10.length > 0
    ? ref15x10.reduce((s, t) => s + (Number(t.pnl_usd) || 0), 0)
    : trades.reduce((s, t) => s + (Number(t.pnl_usd) || 0), 0) / (trades.length > 0 ? trades.length / new Set(trades.map(t => `${t.margin_used}-${t.leverage}`)).size : 1);

  const leverageGroups: Record<number, typeof trades> = {};
  trades.forEach(t => {
    const lev = t.leverage;
    if (!leverageGroups[lev]) leverageGroups[lev] = [];
    leverageGroups[lev].push(t);
  });

  const byLeverage = Object.entries(leverageGroups)
    .map(([lev, group]) => {
      const w = group.filter(t => t.result === 'win').length;
      const l = group.filter(t => t.result === 'liquidated').length;
      return {
        leverage: Number(lev),
        trades: group.length,
        wins: w,
        losses: group.filter(t => t.result === 'loss').length,
        liquidated: l,
        winRate: group.length > 0 ? (w / group.length) * 100 : 0,
        avgPnl: group.length > 0 ? group.reduce((s, t) => s + (Number(t.pnl_pct) || 0), 0) / group.length : 0,
        avgR: group.length > 0 ? group.reduce((s, t) => s + (Number(t.r_multiple) || 0), 0) / group.length : 0,
        liqRate: group.length > 0 ? (l / group.length) * 100 : 0,
      };
    })
    .sort((a, b) => a.leverage - b.leverage);

  const marginGroups: Record<number, typeof trades> = {};
  trades.forEach(t => {
    const m = Number(t.margin_used);
    if (!marginGroups[m]) marginGroups[m] = [];
    marginGroups[m].push(t);
  });

  const byMargin = Object.entries(marginGroups)
    .map(([m, group]) => {
      const w = group.filter(t => t.result === 'win').length;
      const l = group.filter(t => t.result === 'liquidated').length;
      return {
        margin: Number(m),
        trades: group.length,
        winRate: group.length > 0 ? (w / group.length) * 100 : 0,
        avgPnl: group.length > 0 ? group.reduce((s, t) => s + (Number(t.pnl_pct) || 0), 0) / group.length : 0,
        totalPnl: group.reduce((s, t) => s + (Number(t.pnl_usd) || 0), 0),
        liqRate: group.length > 0 ? (l / group.length) * 100 : 0,
      };
    })
    .sort((a, b) => a.margin - b.margin);

  const coinGroups: Record<string, { trades: typeof trades; pumps: typeof pumps }> = {};
  trades.forEach(t => {
    if (!coinGroups[t.symbol]) coinGroups[t.symbol] = { trades: [], pumps: [] };
    coinGroups[t.symbol].trades.push(t);
  });
  pumps.forEach(p => {
    if (!coinGroups[p.symbol]) coinGroups[p.symbol] = { trades: [], pumps: [] };
    coinGroups[p.symbol].pumps.push(p);
  });

  const topCoins = Object.entries(coinGroups)
    .map(([symbol, group]) => {
      const ref = group.trades.filter(t => Number(t.margin_used) === refMargin && t.leverage === refLeverage);
      const w = ref.length > 0 ? ref.filter(t => t.result === 'win').length : 0;
      return {
        symbol,
        pumps: group.pumps.length,
        trades: ref.length,
        winRate: ref.length > 0 ? (w / ref.length) * 100 : 0,
        totalPnl: ref.reduce((s, t) => s + (Number(t.pnl_usd) || 0), 0),
        avgPumpPct: group.pumps.length > 0 ? group.pumps.reduce((s, p) => s + Number(p.pump_pct), 0) / group.pumps.length : 0,
        avgHoldTime: ref.length > 0 ? ref.reduce((s, t) => s + (Number(t.hold_duration_minutes) || 0), 0) / ref.length : 0,
      };
    })
    .sort((a, b) => b.totalPnl - a.totalPnl)
    .slice(0, 20);

  let filteredTrades = [...trades];
  if (resultFilter) filteredTrades = filteredTrades.filter(t => t.result === resultFilter);
  if (leverageFilter) filteredTrades = filteredTrades.filter(t => t.leverage === Number(leverageFilter));
  if (marginFilter) filteredTrades = filteredTrades.filter(t => Number(t.margin_used) === Number(marginFilter));
  if (coinFilter) filteredTrades = filteredTrades.filter(t => t.symbol === coinFilter);

  const validSorts = ['entry_time', 'pnl_usd', 'pnl_pct', 'r_multiple', 'hold_duration_minutes'];
  const actualSort = validSorts.includes(sortBy) ? sortBy : 'entry_time';
  filteredTrades.sort((a, b) => {
    const av = Number(a[actualSort]) || 0;
    const bv = Number(b[actualSort]) || 0;
    return sortDir === 'asc' ? av - bv : bv - av;
  });

  const totalFiltered = filteredTrades.length;
  const paginatedTrades = fetchAll ? filteredTrades : filteredTrades.slice((page - 1) * limit, page * limit);

  return NextResponse.json({
    run,
    summary: {
      totalPumps: pumps.length,
      totalTrades,
      wins,
      losses,
      liquidations,
      winRate,
      avgR,
      avgPnl,
      liqRate,
      netPnl15x10,
    },
    byLeverage,
    byMargin,
    topCoins,
    trades: paginatedTrades,
    totalFiltered,
    page,
    totalPages: Math.ceil(totalFiltered / limit),
  });
}
