import ccxt from 'ccxt';

export function createExchange() {
  const opts: any = {
    hostname: 'bytick.com',
    options: { defaultType: 'swap' },
  };
  if (process.env.BYBIT_API_KEY) {
    opts.apiKey = process.env.BYBIT_API_KEY;
    opts.secret = process.env.BYBIT_API_SECRET;
  }
  return new ccxt.bybit(opts);
}

export async function getAllUsdtPerps(exchange: any): Promise<string[]> {
  const markets = await exchange.loadMarkets();
  return Object.keys(markets).filter(s =>
    markets[s].type === 'swap' &&
    s.endsWith(':USDT') &&
    markets[s].active
  );
}

export async function fetchCandles(
  exchange: any,
  symbol: string,
  timeframe: string,
  since: number
): Promise<number[][]> {
  let candles: number[][] = [];
  let fetchSince = since;
  const now = Date.now();

  while (fetchSince < now) {
    try {
      const batch = await exchange.fetchOHLCV(symbol, timeframe, fetchSince, 1000);
      if (!batch || batch.length === 0) break;
      candles = candles.concat(batch);
      fetchSince = batch[batch.length - 1][0] + 1;
      await new Promise(r => setTimeout(r, 150));
    } catch (e) {
      console.error(`Failed to fetch candles for ${symbol}:`, e);
      break;
    }
  }

  return candles;
}

export function detectPumps(
  candles: number[][],
  threshold: number = 0.15,
  windowMinutes: number = 30,
  candleMinutes: number = 5
): any[] {
  const windowSize = Math.floor(windowMinutes / candleMinutes);
  const pumps: any[] = [];
  const usedPeaks = new Set<number>();

  for (let i = windowSize; i < candles.length; i++) {
    let minPrice = Infinity;
    let minIndex = i - windowSize;
    for (let j = i - windowSize; j <= i; j++) {
      if (candles[j][1] < minPrice) {
        minPrice = candles[j][1];
        minIndex = j;
      }
    }

    let maxPrice = 0;
    let maxIndex = minIndex;
    for (let j = minIndex; j <= i; j++) {
      if (candles[j][2] > maxPrice) {
        maxPrice = candles[j][2];
        maxIndex = j;
      }
    }

    const pumpPct = (maxPrice - minPrice) / minPrice;

    if (pumpPct >= threshold && !usedPeaks.has(maxIndex)) {
      usedPeaks.add(maxIndex);

      const windowVolume = candles.slice(minIndex, maxIndex + 1).reduce((sum, c) => sum + c[5], 0);
      const avgCandlesBefore = candles.slice(Math.max(0, minIndex - 20), minIndex);
      const avgVolume = avgCandlesBefore.length > 0
        ? avgCandlesBefore.reduce((sum, c) => sum + c[5], 0) / avgCandlesBefore.length * (maxIndex - minIndex + 1)
        : 0;
      const volumeSurgePct = avgVolume > 0 ? ((windowVolume - avgVolume) / avgVolume) * 100 : 0;

      pumps.push({
        startTime: candles[minIndex][0],
        peakTime: candles[maxIndex][0],
        startPrice: minPrice,
        peakPrice: maxPrice,
        pumpPct,
        durationMinutes: (candles[maxIndex][0] - candles[minIndex][0]) / 60000,
        peakIndex: maxIndex,
        volumeSurgePct,
      });
    }
  }

  return pumps;
}

export function simulateShort(
  candles: number[][],
  pump: any,
  margin: number,
  leverage: number,
  pullbackEntry: number = 0.03,
  slBuffer: number = 0.02,
  tpReversion: number = 0.5
): any | null {
  const peakIndex = pump.peakIndex;
  if (!peakIndex || peakIndex >= candles.length - 1) return null;

  for (let i = peakIndex + 1; i < Math.min(peakIndex + 60, candles.length); i++) {
    const pullbackFromPeak = (pump.peakPrice - candles[i][3]) / pump.peakPrice;

    if (pullbackFromPeak >= pullbackEntry) {
      const entryPrice = candles[i][4];
      const stopLoss = pump.peakPrice * (1 + slBuffer);
      const moveSize = pump.peakPrice - pump.startPrice;
      const takeProfit = pump.peakPrice - (moveSize * tpReversion);

      const notional = margin * leverage;
      const riskPerUnit = (stopLoss - entryPrice) / entryPrice;
      const liqPrice = entryPrice * (1 + (1 / leverage) * 0.95);

      for (let j = i + 1; j < Math.min(i + 288, candles.length); j++) {
        const high = candles[j][2];
        const low = candles[j][3];

        if (high >= liqPrice) {
          return {
            entryPrice,
            entryTime: candles[i][0],
            exitPrice: liqPrice,
            exitTime: candles[j][0],
            stopLoss,
            takeProfit,
            pnlPct: -(1 / leverage) * 0.95,
            pnlUsd: -margin * 0.95,
            margin,
            leverage,
            result: 'liquidated',
            rMultiple: -1,
            holdDuration: (candles[j][0] - candles[i][0]) / 60000,
          };
        }

        if (high >= stopLoss) {
          const pnlPct = -riskPerUnit;
          return {
            entryPrice,
            entryTime: candles[i][0],
            exitPrice: stopLoss,
            exitTime: candles[j][0],
            stopLoss,
            takeProfit,
            pnlPct,
            pnlUsd: notional * pnlPct,
            margin,
            leverage,
            result: 'loss',
            rMultiple: -1,
            holdDuration: (candles[j][0] - candles[i][0]) / 60000,
          };
        }

        if (low <= takeProfit) {
          const pnlPct = (entryPrice - takeProfit) / entryPrice;
          return {
            entryPrice,
            entryTime: candles[i][0],
            exitPrice: takeProfit,
            exitTime: candles[j][0],
            stopLoss,
            takeProfit,
            pnlPct,
            pnlUsd: notional * pnlPct,
            margin,
            leverage,
            result: 'win',
            rMultiple: pnlPct / riskPerUnit,
            holdDuration: (candles[j][0] - candles[i][0]) / 60000,
          };
        }
      }

      const lastCandle = candles[Math.min(i + 287, candles.length - 1)];
      const lastPrice = lastCandle[4];
      const pnlPct = (entryPrice - lastPrice) / entryPrice;
      return {
        entryPrice,
        entryTime: candles[i][0],
        exitPrice: lastPrice,
        exitTime: lastCandle[0],
        stopLoss,
        takeProfit,
        pnlPct,
        pnlUsd: notional * pnlPct,
        margin,
        leverage,
        result: pnlPct > 0 ? 'win' : 'loss',
        rMultiple: pnlPct / riskPerUnit,
        holdDuration: (lastCandle[0] - candles[i][0]) / 60000,
      };
    }
  }

  return null;
}
