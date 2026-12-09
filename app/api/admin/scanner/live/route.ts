import { NextRequest, NextResponse } from 'next/server';
import { createClient as createServerClient } from '@/lib/supabase/server';

const BYBIT_API = 'https://api.bybit.com/v5/market';

export async function GET(req: NextRequest) {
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

    const { searchParams } = new URL(req.url);
    const threshold = parseFloat(searchParams.get('threshold') || '15');

    const res = await fetch(`${BYBIT_API}/tickers?category=linear`, {
      headers: { 'Accept': 'application/json' },
      next: { revalidate: 0 },
    });
    if (!res.ok) throw new Error(`Bybit API error: ${res.status}`);
    const json = await res.json();
    if (json.retCode !== 0) throw new Error(json.retMsg || 'Bybit error');

    const tickers = json.result?.list || [];
    const usdtPairs = tickers.filter((t: any) => t.symbol.endsWith('USDT'));

    const pumping = usdtPairs
      .map((t: any) => {
        const price = parseFloat(t.lastPrice) || 0;
        const high24h = parseFloat(t.highPrice24h) || 0;
        const low24h = parseFloat(t.lowPrice24h) || 0;
        const volume24h = parseFloat(t.turnover24h) || 0;
        const pullbackFromHigh = high24h > 0 ? ((high24h - price) / high24h) * 100 : 0;

        return {
          symbol: t.symbol,
          price,
          change24h: (parseFloat(t.price24hPcnt) || 0) * 100,
          high24h,
          low24h,
          volume24h,
          nearHigh: high24h > 0 && price > high24h * 0.97,
          pullbackFromHigh,
        };
      })
      .filter((t: any) => t.change24h >= threshold && t.volume24h > 500000)
      .sort((a: any, b: any) => b.change24h - a.change24h)
      .slice(0, 50);

    return NextResponse.json({
      pumping,
      scannedAt: new Date().toISOString(),
      totalPairs: usdtPairs.length,
    });
  } catch (error: any) {
    console.error('Live scanner error:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'Scanner failed' }, { status: 500 });
  }
}
