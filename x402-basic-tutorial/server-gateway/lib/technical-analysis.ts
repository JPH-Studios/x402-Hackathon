export type Candle = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
};

export type ChartTimeframe = '1D' | '7D' | '1M' | '1Y';

export type ChartSeries = {
  candles: Candle[];
  sma20: (number | null)[];
  sma50: (number | null)[];
};

export type TechnicalSignal = {
  label: string;
  detail: string;
  bias: 'bullish' | 'bearish' | 'neutral';
};

export type TechnicalAnalysis = {
  recommendation: 'BUY' | 'HOLD' | 'SELL';
  score: number;
  rsi14: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  priceVsSma50: string | null;
  trend20dPct: number | null;
  signals: TechnicalSignal[];
  rationale: string;
};

const YAHOO_UA = 'Mozilla/5.0 (compatible; StockAgent/1.0)';

async function fetchYahooSeries(
  stock: string,
  range: string,
  interval: string,
): Promise<Candle[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(stock)}?interval=${interval}&range=${range}`;
  const res = await fetch(url, { headers: { 'User-Agent': YAHOO_UA } });
  if (!res.ok) return [];

  const data = await res.json();
  const block = data?.chart?.result?.[0];
  if (!block?.timestamp?.length) return [];

  const q = block.indicators.quote[0];
  const candles: Candle[] = [];
  for (let i = 0; i < block.timestamp.length; i++) {
    const close = q.close[i];
    if (close == null || Number.isNaN(close)) continue;
    candles.push({
      t: block.timestamp[i] * 1000,
      o: q.open[i] ?? close,
      h: q.high[i] ?? close,
      l: q.low[i] ?? close,
      c: close,
      v: q.volume[i] ?? undefined,
    });
  }
  return candles;
}

async function fetchFinnhubDaily(stock: string, finnhubApiKey: string, days = 365): Promise<Candle[]> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - days * 24 * 3600;
  const url = `https://finnhub.io/api/v1/stock/candle?symbol=${encodeURIComponent(stock)}&resolution=D&from=${from}&to=${to}&token=${finnhubApiKey}`;
  const res = await fetch(url);
  if (!res.ok) return [];

  const data = await res.json();
  if (data.s !== 'ok' || !Array.isArray(data.t)) return [];

  return data.t.map((t: number, i: number) => ({
    t: t * 1000,
    o: data.o[i],
    h: data.h[i],
    l: data.l[i],
    c: data.c[i],
    v: data.v[i],
  }));
}

export async function fetchChartSeries(
  stock: string,
  finnhubApiKey?: string,
): Promise<Record<ChartTimeframe, ChartSeries>> {
  const [intraday, week, month, finnhubDaily, yearFallback] = await Promise.all([
    fetchYahooSeries(stock, '1d', '5m'),
    fetchYahooSeries(stock, '5d', '30m'),
    fetchYahooSeries(stock, '1mo', '1d'),
    finnhubApiKey ? fetchFinnhubDaily(stock, finnhubApiKey, 400) : Promise.resolve([]),
    fetchYahooSeries(stock, '1y', '1d'),
  ]);

  const year = finnhubDaily.length >= 50 ? finnhubDaily : yearFallback;

  return {
    '1D': withMovingAverages(intraday),
    '7D': withMovingAverages(week),
    '1M': withMovingAverages(month),
    '1Y': withMovingAverages(year),
  };
}

function smaAt(closes: number[], period: number, index: number): number | null {
  if (index + 1 < period) return null;
  const slice = closes.slice(index + 1 - period, index + 1);
  return slice.reduce((sum, v) => sum + v, 0) / period;
}

function withMovingAverages(candles: Candle[]): ChartSeries {
  const closes = candles.map(c => c.c);
  const sma20 = closes.map((_, i) => smaAt(closes, 20, i));
  const sma50 = closes.map((_, i) => smaAt(closes, 50, i));
  return { candles, sma20, sma50 };
}

function computeRSI(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function lastSma(closes: number[], period: number): number | null {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  return slice.reduce((sum, v) => sum + v, 0) / period;
}

export function computeTechnicalAnalysis(dailyCandles: Candle[]): TechnicalAnalysis {
  const closes = dailyCandles.map(c => c.c);
  if (closes.length < 20) {
    return {
      recommendation: 'HOLD',
      score: 0,
      rsi14: null,
      sma20: null,
      sma50: null,
      sma200: null,
      priceVsSma50: null,
      trend20dPct: null,
      signals: [{
        label: 'Insufficient history',
        detail: 'Not enough daily candles to compute reliable indicators.',
        bias: 'neutral',
      }],
      rationale: 'Insufficient price history for a technical recommendation — defaulting to HOLD.',
    };
  }

  const price = closes[closes.length - 1];
  const rsi14 = computeRSI(closes, 14);
  const sma20 = lastSma(closes, 20);
  const sma50 = lastSma(closes, 50);
  const sma200 = lastSma(closes, 200);
  const trend20dPct =
    closes.length >= 21
      ? ((price - closes[closes.length - 21]) / closes[closes.length - 21]) * 100
      : null;

  let score = 0;
  const signals: TechnicalSignal[] = [];

  if (rsi14 != null) {
    if (rsi14 < 30) {
      score += 2;
      signals.push({ label: 'RSI (14)', detail: `${rsi14.toFixed(1)} — oversold`, bias: 'bullish' });
    } else if (rsi14 > 70) {
      score -= 2;
      signals.push({ label: 'RSI (14)', detail: `${rsi14.toFixed(1)} — overbought`, bias: 'bearish' });
    } else {
      signals.push({ label: 'RSI (14)', detail: `${rsi14.toFixed(1)} — neutral zone`, bias: 'neutral' });
    }
  }

  if (sma20 != null && sma50 != null) {
    if (sma20 > sma50) {
      score += 1;
      signals.push({ label: 'Moving averages', detail: 'SMA20 above SMA50 (short-term uptrend)', bias: 'bullish' });
    } else if (sma20 < sma50) {
      score -= 1;
      signals.push({ label: 'Moving averages', detail: 'SMA20 below SMA50 (short-term downtrend)', bias: 'bearish' });
    } else {
      signals.push({ label: 'Moving averages', detail: 'SMA20 ≈ SMA50', bias: 'neutral' });
    }
  }

  if (sma50 != null) {
    if (price > sma50 * 1.02) {
      score += 1;
      signals.push({
        label: 'Price vs SMA50',
        detail: `$${price.toFixed(2)} above 50-day average ($${sma50.toFixed(2)})`,
        bias: 'bullish',
      });
    } else if (price < sma50 * 0.98) {
      score -= 1;
      signals.push({
        label: 'Price vs SMA50',
        detail: `$${price.toFixed(2)} below 50-day average ($${sma50.toFixed(2)})`,
        bias: 'bearish',
      });
    } else {
      signals.push({
        label: 'Price vs SMA50',
        detail: `Trading near 50-day average ($${sma50.toFixed(2)})`,
        bias: 'neutral',
      });
    }
  }

  if (sma200 != null) {
    if (price > sma200) {
      score += 1;
      signals.push({
        label: 'Long-term trend',
        detail: `Price above 200-day SMA ($${sma200.toFixed(2)})`,
        bias: 'bullish',
      });
    } else {
      score -= 1;
      signals.push({
        label: 'Long-term trend',
        detail: `Price below 200-day SMA ($${sma200.toFixed(2)})`,
        bias: 'bearish',
      });
    }
  }

  if (trend20dPct != null) {
    if (trend20dPct > 5) {
      score += 1;
      signals.push({ label: '20-day momentum', detail: `+${trend20dPct.toFixed(1)}%`, bias: 'bullish' });
    } else if (trend20dPct < -5) {
      score -= 1;
      signals.push({ label: '20-day momentum', detail: `${trend20dPct.toFixed(1)}%`, bias: 'bearish' });
    } else {
      signals.push({ label: '20-day momentum', detail: `${trend20dPct.toFixed(1)}%`, bias: 'neutral' });
    }
  }

  let recommendation: 'BUY' | 'HOLD' | 'SELL' = 'HOLD';
  if (score >= 2) recommendation = 'BUY';
  else if (score <= -2) recommendation = 'SELL';

  const rationaleParts: string[] = [];
  if (recommendation === 'BUY') {
    rationaleParts.push('Technical indicators show constructive momentum and trend support.');
  } else if (recommendation === 'SELL') {
    rationaleParts.push('Technical indicators show weakening trend or stretched/overbought conditions.');
  } else {
    rationaleParts.push('Mixed or neutral technical signals — no clear edge.');
  }
  if (rsi14 != null) rationaleParts.push(`RSI ${rsi14.toFixed(1)}.`);
  if (sma50 != null) rationaleParts.push(`Price vs SMA50: ${price >= sma50 ? 'above' : 'below'}.`);

  return {
    recommendation,
    score,
    rsi14,
    sma20,
    sma50,
    sma200,
    priceVsSma50: sma50 != null ? (price >= sma50 ? 'above' : 'below') : null,
    trend20dPct,
    signals,
    rationale: rationaleParts.join(' '),
  };
}
