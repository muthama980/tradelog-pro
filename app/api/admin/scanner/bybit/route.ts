import { NextRequest } from 'next/server';

export const runtime = 'edge';

const BYBIT_API = 'https://api.bybit.com/v5/market';
const ALLOWED = new Set(['instruments-info', 'kline', 'tickers']);

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const endpoint = sp.get('endpoint');
  if (!endpoint || !ALLOWED.has(endpoint)) {
    return Response.json({ error: 'Invalid endpoint' }, { status: 400 });
  }

  const params = new URLSearchParams();
  sp.forEach((v, k) => {
    if (k !== 'endpoint') params.set(k, v);
  });

  const url = `${BYBIT_API}/${endpoint}?${params}`;

  try {
    const res = await fetch(url);
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e: any) {
    return Response.json(
      { error: e.message || 'Proxy fetch failed' },
      { status: 502 }
    );
  }
}
