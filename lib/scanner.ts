// ── Technical Indicators ──

export function calculateEMA(data: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const result = [data[0]];
  for (let i = 1; i < data.length; i++) {
    result.push(data[i] * k + result[i - 1] * (1 - k));
  }
  return result;
}

export function calculateMACD(closes: number[], fast = 12, slow = 26, signal = 9) {
  if (closes.length < slow + signal) return null;
  const emaFast = calculateEMA(closes, fast);
  const emaSlow = calculateEMA(closes, slow);
  const macdLine = emaFast.map((v, i) => v - emaSlow[i]);
  const signalLine = calculateEMA(macdLine, signal);
  const histogram = macdLine.map((v, i) => v - signalLine[i]);
  return { macdLine, signalLine, histogram };
}

export function getMACDTrend(
  histogram: number[],
  macdLine: number[],
  signalLine: number[],
  price: number
): 'bullish_strong' | 'bullish_weak' | 'bearish' {
  const len = histogram.length;
  if (len < 3) return 'bearish';
  const last = histogram[len - 1];
  const prev = histogram[len - 2];
  const prev2 = histogram[len - 3];
  const macd = macdLine[len - 1];
  const sig = signalLine[len - 1];

  if (macd > sig && last > 0 && last > prev && prev > prev2 && macd > price * 0.001) {
    return 'bullish_strong';
  }
  if (macd > sig && last > 0) {
    return 'bullish_weak';
  }
  return 'bearish';
}

// ── Resistance Detection ──

export function findResistanceLevels(candles: number[][], lookback = 100): number[] {
  const data = candles.slice(-lookback);
  const rawLevels: number[] = [];
  for (let i = 2; i < data.length - 2; i++) {
    const high = data[i][2];
    if (
      high > data[i - 1][2] && high > data[i - 2][2] &&
      high > data[i + 1][2] && high > data[i + 2][2]
    ) {
      rawLevels.push(high);
    }
  }
  return clusterLevels(rawLevels, 0.005);
}

function clusterLevels(levels: number[], threshold: number): number[] {
  if (levels.length === 0) return [];
  const sorted = [...levels].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = clusters[clusters.length - 1];
    const avg = last.reduce((s, v) => s + v, 0) / last.length;
    if (Math.abs(sorted[i] - avg) / avg < threshold) {
      last.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }
  return clusters.map(c => c.reduce((s, v) => s + v, 0) / c.length);
}

export function isNearResistance(price: number, levels: number[], threshold = 0.02): boolean {
  return levels.some(level => Math.abs(price - level) / level < threshold);
}

// ── Candle Quality Check ──

export function checkCandleQuality(candles: number[][], startIdx: number, endIdx: number): boolean {
  let fullBodied = 0;
  let total = 0;
  for (let i = startIdx; i <= endIdx && i < candles.length; i++) {
    const [, open, high, low, close] = candles[i];
    const range = high - low;
    if (range <= 0) continue;
    total++;
    const bodyRatio = Math.abs(close - open) / range;
    if (bodyRatio >= 0.6) fullBodied++;
  }
  if (total === 0) return false;
  return fullBodied / total >= 0.6;
}

// ── Double Pump Detection ──

export interface PumpEvent {
  symbol?: string;
  peakPrice: number;
  peakTime: number;
  pumpPct: number;
  startTime: number;
  startPrice: number;
  durationMinutes: number;
  peakIndex: number;
  volumeSurgePct: number;
}

export function checkDoublePump(currentPump: PumpEvent, history: PumpEvent[]): boolean {
  return history.some(p => {
    const timeDiff = (currentPump.peakTime - p.peakTime) / 60000;
    return timeDiff > 10 && timeDiff < 120 && currentPump.peakPrice >= p.peakPrice * 0.97;
  });
}

// ── Seller Trap Detection ──

export function isSellerTrap(candles: number[][], peakIndex: number): boolean {
  const startIdx = Math.max(peakIndex + 1, candles.length - 5);
  const recent = candles.slice(startIdx);
  if (recent.length < 3) return false;

  const peakPrice = candles[peakIndex][2];
  const low = Math.min(...recent.map(c => c[3]));
  const current = recent[recent.length - 1][4];
  const dropFromPeak = (peakPrice - low) / peakPrice;
  const totalDrop = peakPrice - low;
  if (totalDrop <= 0) return false;
  const recovery = (current - low) / totalDrop;

  return dropFromPeak > 0.03 && recovery > 0.8;
}

// ── Aggregate 5m candles to higher timeframe ──

export function aggregateCandles(candles5m: number[][], periodMinutes: number): number[][] {
  const periodMs = periodMinutes * 60000;
  const groups = new Map<number, number[][]>();
  for (const c of candles5m) {
    const bucket = Math.floor(c[0] / periodMs) * periodMs;
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket)!.push(c);
  }
  const result: number[][] = [];
  const sortedKeys = [...groups.keys()].sort((a, b) => a - b);
  for (const key of sortedKeys) {
    const g = groups.get(key)!;
    if (g.length === 0) continue;
    result.push([
      key,
      g[0][1],
      Math.max(...g.map(c => c[2])),
      Math.min(...g.map(c => c[3])),
      g[g.length - 1][4],
      g.reduce((s, c) => s + c[5], 0),
    ]);
  }
  return result;
}

// ── Pump Detection ──

export function detectPumps(
  candles: number[][],
  threshold: number = 0.15,
  windowMinutes: number = 30,
  candleMinutes: number = 5
): PumpEvent[] {
  const windowSize = Math.floor(windowMinutes / candleMinutes);
  const pumps: PumpEvent[] = [];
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

// ── Trade Simulation ──

export interface TradeSetupMeta {
  isDoublePump: boolean;
  macd15mTrend: 'bullish_strong' | 'bullish_weak' | 'bearish';
  macd5mTrend: 'bullish_strong' | 'bullish_weak' | 'bearish';
  nearResistance: boolean;
  isSellerTrap: boolean;
  candleQuality: boolean;
  tp1Pnl?: number;
  tp2Pnl?: number;
}

export function simulateShort(
  candles: number[][],
  pump: PumpEvent,
  margin: number,
  leverage: number,
  pullbackEntry: number = 0.03,
  slBuffer: number = 0.02,
  rrTarget: '1:1' | '1:2' | 'reversion' = 'reversion',
  tpReversion: number = 0.5
): any | null {
  const peakIndex = pump.peakIndex;
  if (peakIndex == null || peakIndex >= candles.length - 1) return null;

  for (let i = peakIndex + 1; i < Math.min(peakIndex + 120, candles.length); i++) {
    const pullbackFromPeak = (pump.peakPrice - candles[i][3]) / pump.peakPrice;

    if (pullbackFromPeak >= pullbackEntry) {
      const entryPrice = candles[i][4];
      const stopLoss = pump.peakPrice * (1 + slBuffer);

      let takeProfit: number;
      const riskDistance = stopLoss - entryPrice;

      if (rrTarget === '1:1') {
        takeProfit = entryPrice - riskDistance;
      } else if (rrTarget === '1:2') {
        takeProfit = entryPrice - riskDistance * 2;
      } else {
        const pumpMove = pump.peakPrice - pump.startPrice;
        takeProfit = pump.peakPrice - (pumpMove * tpReversion);
      }

      if (takeProfit >= entryPrice) return null;
      if (stopLoss <= entryPrice) return null;

      const tp1 = entryPrice - riskDistance;
      const tp2 = entryPrice - riskDistance * 2;

      const notional = margin * leverage;
      const riskPerUnit = (stopLoss - entryPrice) / entryPrice;
      const liqPrice = entryPrice * (1 + (1 / leverage) * 0.95);

      for (let j = i + 1; j < Math.min(i + 288, candles.length); j++) {
        const high = candles[j][2];
        const low = candles[j][3];

        if (high >= liqPrice) {
          return {
            entryPrice, entryTime: candles[i][0],
            exitPrice: liqPrice, exitTime: candles[j][0],
            stopLoss, takeProfit, tp1, tp2,
            pnlPct: -(1 / leverage) * 0.95,
            pnlUsd: -margin * 0.95,
            tp1Pnl: notional * (-(liqPrice - entryPrice) / entryPrice),
            tp2Pnl: notional * (-(liqPrice - entryPrice) / entryPrice),
            margin, leverage, result: 'liquidated', rMultiple: -1,
            holdDuration: (candles[j][0] - candles[i][0]) / 60000,
          };
        }

        if (high >= stopLoss) {
          const pnlPct = -(stopLoss - entryPrice) / entryPrice;
          return {
            entryPrice, entryTime: candles[i][0],
            exitPrice: stopLoss, exitTime: candles[j][0],
            stopLoss, takeProfit, tp1, tp2,
            pnlPct, pnlUsd: notional * pnlPct,
            tp1Pnl: notional * pnlPct,
            tp2Pnl: notional * pnlPct,
            margin, leverage, result: 'loss', rMultiple: -1,
            holdDuration: (candles[j][0] - candles[i][0]) / 60000,
          };
        }

        if (low <= takeProfit) {
          const pnlPct = (entryPrice - takeProfit) / entryPrice;
          const tp1PnlPct = tp1 >= takeProfit ? (entryPrice - tp1) / entryPrice : pnlPct;
          const tp2PnlPct = tp2 >= 0 && tp2 < takeProfit ? (entryPrice - tp2) / entryPrice : pnlPct;
          return {
            entryPrice, entryTime: candles[i][0],
            exitPrice: takeProfit, exitTime: candles[j][0],
            stopLoss, takeProfit, tp1, tp2,
            pnlPct, pnlUsd: notional * pnlPct,
            tp1Pnl: notional * tp1PnlPct,
            tp2Pnl: notional * tp2PnlPct,
            margin, leverage, result: 'win',
            rMultiple: pnlPct / riskPerUnit,
            holdDuration: (candles[j][0] - candles[i][0]) / 60000,
          };
        }
      }

      const lastCandle = candles[Math.min(i + 287, candles.length - 1)];
      const lastPrice = lastCandle[4];
      const pnlPct = (entryPrice - lastPrice) / entryPrice;
      return {
        entryPrice, entryTime: candles[i][0],
        exitPrice: lastPrice, exitTime: lastCandle[0],
        stopLoss, takeProfit, tp1, tp2,
        pnlPct, pnlUsd: notional * pnlPct,
        tp1Pnl: notional * Math.min(pnlPct, (entryPrice - tp1) / entryPrice),
        tp2Pnl: notional * Math.min(pnlPct, (entryPrice - tp2) / entryPrice),
        margin, leverage,
        result: pnlPct > 0 ? 'win' : 'loss',
        rMultiple: pnlPct / riskPerUnit,
        holdDuration: (lastCandle[0] - candles[i][0]) / 60000,
      };
    }
  }

  return null;
}

// ── Analyze a pump with all filters ──

export function analyzePump(
  candles5m: number[][],
  pump: PumpEvent,
  pumpHistory: PumpEvent[]
): TradeSetupMeta {
  const closes5m = candles5m.map(c => c[4]);
  const macd5m = calculateMACD(closes5m);
  let macd5mTrend: 'bullish_strong' | 'bullish_weak' | 'bearish' = 'bearish';
  if (macd5m) {
    const price = closes5m[closes5m.length - 1];
    macd5mTrend = getMACDTrend(macd5m.histogram, macd5m.macdLine, macd5m.signalLine, price);
  }

  const candles15m = aggregateCandles(candles5m, 15);
  const closes15m = candles15m.map(c => c[4]);
  const macd15m = calculateMACD(closes15m);
  let macd15mTrend: 'bullish_strong' | 'bullish_weak' | 'bearish' = 'bearish';
  if (macd15m) {
    const price = closes15m[closes15m.length - 1];
    macd15mTrend = getMACDTrend(macd15m.histogram, macd15m.macdLine, macd15m.signalLine, price);
  }

  const candles30m = aggregateCandles(candles5m, 30);
  const candles1h = aggregateCandles(candles5m, 60);
  const res15m = findResistanceLevels(candles15m);
  const res30m = findResistanceLevels(candles30m);
  const res1h = findResistanceLevels(candles1h);
  const allResistance = [...res15m, ...res30m, ...res1h];
  const nearRes = isNearResistance(pump.peakPrice, allResistance);

  const dblPump = checkDoublePump(pump, pumpHistory);

  const startIdx = candles5m.findIndex(c => c[0] >= pump.startTime);
  const endIdx = candles5m.findIndex(c => c[0] >= pump.peakTime);
  const quality = startIdx >= 0 && endIdx >= 0
    ? checkCandleQuality(candles5m, startIdx, endIdx)
    : true;

  const trap = isSellerTrap(candles5m, pump.peakIndex);

  return {
    isDoublePump: dblPump,
    macd15mTrend,
    macd5mTrend,
    nearResistance: nearRes,
    isSellerTrap: trap,
    candleQuality: quality,
  };
}
