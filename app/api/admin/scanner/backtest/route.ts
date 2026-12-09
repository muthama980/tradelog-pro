import { NextResponse } from 'next/server';
import { createClient as createServerClient } from '@/lib/supabase/server';
import { createClient } from '@supabase/supabase-js';
import { createExchange, getAllUsdtPerps, fetchCandles, detectPumps, simulateShort } from '@/lib/scanner';

export const maxDuration = 60;
export const preferredRegion = 'sin1';

export async function POST(request: Request) {
  try {
    console.log('Backtest route hit');
    const supabase = createServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { data: profile } = await supabase
      .from('profiles')
      .select('is_admin')
      .eq('id', user.id)
      .single();
    if (!profile?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const body = await request.json();
    const {
      startIndex = 0,
      batchSize = 3,
      runId,
      threshold = 0.15,
      margins = [15, 25, 50],
      leverages = [5, 10, 15, 20, 25],
      days = 30,
    } = body;

    const exchange = createExchange();
    const allSymbols = await getAllUsdtPerps(exchange);

    let currentRunId = runId;
    if (!currentRunId) {
      const { data: run } = await supabaseAdmin
        .from('scanner_runs')
        .insert({
          status: 'running',
          total_coins: allSymbols.length,
          coins_processed: 0,
          settings: { threshold, margins, leverages, days },
        })
        .select('id')
        .single();
      currentRunId = run?.id;
    }

    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const endIndex = Math.min(startIndex + batchSize, allSymbols.length);
    const batchSymbols = allSymbols.slice(startIndex, endIndex);

    let batchPumps = 0;
    let batchTrades = 0;

    for (const symbol of batchSymbols) {
      try {
        await supabaseAdmin
          .from('scanner_runs')
          .update({ current_coin: symbol, coins_processed: startIndex + batchSymbols.indexOf(symbol) + 1 })
          .eq('id', currentRunId);

        const candles = await fetchCandles(exchange, symbol, '5m', since);
        if (candles.length < 100) continue;

        const pumps = detectPumps(candles, threshold);
        batchPumps += pumps.length;

        for (const pump of pumps) {
          const { data: pumpEvent } = await supabaseAdmin
            .from('pump_events')
            .insert({
              run_id: currentRunId,
              symbol: symbol.replace(':USDT', '').replace('/', ''),
              pump_start_time: new Date(pump.startTime).toISOString(),
              pump_peak_time: new Date(pump.peakTime).toISOString(),
              pump_start_price: pump.startPrice,
              pump_peak_price: pump.peakPrice,
              pump_pct: pump.pumpPct * 100,
              pump_duration_minutes: pump.durationMinutes,
              volume_surge_pct: pump.volumeSurgePct,
            })
            .select('id')
            .single();

          for (const margin of margins) {
            for (const lev of leverages) {
              const trade = simulateShort(candles, pump, margin, lev);
              if (trade) {
                batchTrades++;
                await supabaseAdmin
                  .from('scanner_trades')
                  .insert({
                    run_id: currentRunId,
                    pump_event_id: pumpEvent?.id,
                    symbol: symbol.replace(':USDT', '').replace('/', ''),
                    entry_price: trade.entryPrice,
                    entry_time: new Date(trade.entryTime).toISOString(),
                    exit_price: trade.exitPrice,
                    exit_time: new Date(trade.exitTime).toISOString(),
                    stop_loss: trade.stopLoss,
                    take_profit: trade.takeProfit,
                    pnl_pct: trade.pnlPct * 100,
                    pnl_usd: trade.pnlUsd,
                    margin_used: trade.margin,
                    leverage: trade.leverage,
                    result: trade.result,
                    r_multiple: trade.rMultiple,
                    hold_duration_minutes: trade.holdDuration,
                  });
              }
            }
          }
        }
      } catch (e) {
        console.error(`Error processing ${symbol}:`, e);
        continue;
      }
    }

    const isComplete = endIndex >= allSymbols.length;

    if (isComplete) {
      await supabaseAdmin
        .from('scanner_runs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
          coins_processed: allSymbols.length,
          pumps_found: batchPumps,
          trades_simulated: batchTrades,
        })
        .eq('id', currentRunId);
    }

    return NextResponse.json({
      runId: currentRunId,
      coinsProcessed: endIndex,
      totalCoins: allSymbols.length,
      batchPumpsFound: batchPumps,
      batchTradesSimulated: batchTrades,
      isComplete,
      nextIndex: isComplete ? null : endIndex,
    });
  } catch (error: any) {
    console.error('Backtest error:', error?.message || error);
    return NextResponse.json({ error: 'Backtest failed', detail: error?.message }, { status: 500 });
  }
}
