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

    const body = await request.json();
    const { action } = body;

    if (action === 'create') {
      const { data: run } = await supabaseAdmin
        .from('scanner_runs')
        .insert({
          status: 'running',
          total_coins: body.totalCoins,
          coins_processed: 0,
          settings: body.settings,
        })
        .select('id')
        .single();
      return NextResponse.json({ runId: run?.id });
    }

    if (action === 'progress') {
      await supabaseAdmin
        .from('scanner_runs')
        .update({
          coins_processed: body.coinsProcessed,
          current_coin: body.currentCoin,
          pumps_found: body.pumpsFound || 0,
          trades_simulated: body.tradesSimulated || 0,
        })
        .eq('id', body.runId);
      return NextResponse.json({ ok: true });
    }

    if (action === 'complete') {
      await supabaseAdmin
        .from('scanner_runs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
        })
        .eq('id', body.runId);
      return NextResponse.json({ ok: true });
    }

    if (action === 'delete') {
      await supabaseAdmin.from('scanner_trades').delete().eq('run_id', body.runId);
      await supabaseAdmin.from('pump_events').delete().eq('run_id', body.runId);
      await supabaseAdmin.from('scanner_runs').delete().eq('id', body.runId);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (error: any) {
    console.error('Backtest route error:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'Failed' }, { status: 500 });
  }
}
