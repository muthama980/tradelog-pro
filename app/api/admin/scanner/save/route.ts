import { NextResponse } from 'next/server';
import { createClient as createServerClient } from '@/lib/supabase/server';
import { createClient } from '@supabase/supabase-js';

export async function POST(request: Request) {
  try {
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

    const { runId, symbol, results } = await request.json();

    for (const { pump, trades } of results) {
      const { data: pumpEvent, error: pumpError } = await supabaseAdmin
        .from('pump_events')
        .insert({
          run_id: runId,
          symbol,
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

      if (pumpError) {
        console.error('Pump insert error:', pumpError.message, pumpError.details);
        return NextResponse.json({ error: `Pump insert failed: ${pumpError.message}` }, { status: 500 });
      }

      if (trades.length > 0 && pumpEvent) {
        const tradeRows = trades.map((t: any) => ({
          run_id: runId,
          pump_event_id: pumpEvent.id,
          symbol,
          entry_price: t.entryPrice,
          entry_time: new Date(t.entryTime).toISOString(),
          exit_price: t.exitPrice,
          exit_time: new Date(t.exitTime).toISOString(),
          stop_loss: t.stopLoss,
          take_profit: t.takeProfit,
          pnl_pct: t.pnlPct * 100,
          pnl_usd: t.pnlUsd,
          margin_used: t.margin,
          leverage: t.leverage,
          result: t.result,
          r_multiple: t.rMultiple,
          hold_duration_minutes: t.holdDuration,
        }));
        const { error: tradeError } = await supabaseAdmin.from('scanner_trades').insert(tradeRows);
        if (tradeError) {
          console.error('Trade insert error:', tradeError.message, tradeError.details);
          return NextResponse.json({ error: `Trade insert failed: ${tradeError.message}` }, { status: 500 });
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error('Save error:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'Failed' }, { status: 500 });
  }
}
