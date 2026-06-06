export type StockAnalysis = {
  stock: string;
  companyName?: string;
  description?: string;
  currentPrice?: number;
  priceChange?: number;
  recommendation: 'BUY' | 'HOLD' | 'SELL';
  analysis: string;
  source: string;
  paidVia: string;
  timestamp: string;
};

export type CompanyProfile = {
  companyName: string;
  ticker: string;
  exchange?: string;
  industry?: string;
  country?: string;
  overview: string;
  currentPrice?: number;
  priceChange?: number;
  marketContext: string;
};

export type CompanyInfo = {
  companyName: string;
  overview: string;
  industry?: string;
  exchange?: string;
  country?: string;
  currentPrice?: number;
  priceChange?: number;
};

export type StockQuote = {
  currentPrice: number;
  priceChange?: number;
  source: 'finnhub' | 'yahoo';
};

/** Finnhub first, Yahoo Finance as fallback (no API key needed). */
export async function fetchStockQuote(
  stock: string,
  finnhubApiKey?: string,
): Promise<StockQuote | null> {
  if (finnhubApiKey) {
    try {
      const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${stock}&token=${finnhubApiKey}`);
      const quote = await res.json();
      if (quote.c && Number(quote.c) > 0) {
        return {
          currentPrice: Number(quote.c),
          priceChange: quote.dp != null ? Number(quote.dp) : undefined,
          source: 'finnhub',
        };
      }
    } catch {
      /* try fallback */
    }
  }

  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(stock)}?interval=1d&range=1d`,
      { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StockAgent/1.0)' } },
    );
    const data = await res.json();
    const meta = data?.chart?.result?.[0]?.meta;
    const price = meta?.regularMarketPrice;
    if (price && Number(price) > 0) {
      const prev = meta.chartPreviousClose ?? meta.previousClose;
      const changePct =
        prev && prev > 0 ? ((Number(price) - Number(prev)) / Number(prev)) * 100 : undefined;
      return {
        currentPrice: Number(price),
        priceChange: changePct,
        source: 'yahoo',
      };
    }
  } catch {
    /* no quote */
  }

  return null;
}

function withQuote(info: CompanyInfo, quote: StockQuote | null): CompanyInfo {
  if (!quote) return info;
  return {
    ...info,
    currentPrice: quote.currentPrice,
    priceChange: quote.priceChange ?? info.priceChange,
  };
}

function parseAiJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```json\n?|\n?```/g, '').trim();
  if (!cleaned || cleaned === '{}') return null;
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function isUsableText(text: string): boolean {
  const t = text.trim();
  return t.length >= 30 && t !== '{}' && !/^\{\s*\}$/.test(t);
}

function parseRecommendation(value: unknown): 'BUY' | 'HOLD' | 'SELL' {
  const rec = String(value || '').toUpperCase();
  if (rec === 'BUY' || rec === 'SELL' || rec === 'HOLD') return rec;
  return 'HOLD';
}

function parseAiAnalysis(
  raw: string,
  fallback: string,
): { recommendation: 'BUY' | 'HOLD' | 'SELL'; analysis: string } {
  const parsed = parseAiJson(raw);
  let recommendation = parseRecommendation(parsed?.recommendation);
  let analysis = typeof parsed?.analysis === 'string' ? parsed.analysis : '';

  if (!isUsableText(analysis)) {
    const upper = raw.toUpperCase();
    if (upper.includes('BUY')) recommendation = 'BUY';
    else if (upper.includes('SELL')) recommendation = 'SELL';
    analysis = raw
      .replace(/```json\n?|\n?```/g, '')
      .replace(/^\s*\{[\s\S]*\}\s*$/, '')
      .replace(/^(BUY|HOLD|SELL)[\s:.-]*/i, '')
      .trim();
  }

  if (!isUsableText(analysis)) {
    analysis = fallback;
  }

  return { recommendation, analysis };
}

export async function fetchCompanyProfile(
  stock: string,
  finnhubApiKey: string | undefined,
): Promise<CompanyProfile | null> {
  if (!finnhubApiKey) return null;

  try {
    const [quoteRes, newsRes, profileRes] = await Promise.all([
      fetch(`https://finnhub.io/api/v1/quote?symbol=${stock}&token=${finnhubApiKey}`),
      fetch(`https://finnhub.io/api/v1/company-news?symbol=${stock}&from=2024-01-01&to=2026-12-31&token=${finnhubApiKey}`),
      fetch(`https://finnhub.io/api/v1/stock/profile2?symbol=${stock}&token=${finnhubApiKey}`),
    ]);

    const quote = await quoteRes.json();
    const news = await newsRes.json();
    const profile = await profileRes.json();

    if (!profile.name && !quote.c) return null;

    let marketContext = '';
    if (quote.c) {
      marketContext += `Current price: $${quote.c}, Change: ${quote.dp?.toFixed(2)}%, High: $${quote.h}, Low: $${quote.l}. `;
    }
    if (Array.isArray(news) && news.length > 0) {
      const headlines = news.slice(0, 3).map((n: { headline: string }) => n.headline).join('. ');
      marketContext += `Recent news: ${headlines}`;
    }

    const companyName = profile.name || stock;
    const paragraphs: string[] = [];

    paragraphs.push(
      `${companyName} (${stock}) is a publicly traded company${profile.exchange ? ` listed on ${profile.exchange}` : ''}.`,
    );

    if (profile.finnhubIndustry) {
      paragraphs.push(
        `The company operates in the ${profile.finnhubIndustry} industry${profile.country ? ` with headquarters in ${profile.country}` : ''}.`,
      );
    }

    if (profile.ipo) paragraphs.push(`It has been publicly traded since ${profile.ipo}.`);
    if (profile.marketCapitalization) {
      const cap = (profile.marketCapitalization * 1_000_000).toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      });
      paragraphs.push(`Estimated market capitalization: ${cap}.`);
    }
    if (profile.weburl) paragraphs.push(`Official website: ${profile.weburl}.`);

    return {
      companyName,
      ticker: profile.ticker || stock,
      exchange: profile.exchange,
      industry: profile.finnhubIndustry,
      country: profile.country,
      overview: paragraphs.join(' '),
      currentPrice: quote.c && Number(quote.c) > 0 ? Number(quote.c) : undefined,
      priceChange: quote.dp,
      marketContext,
    };
  } catch {
    return null;
  }
}

export async function generateCompanyInfoWithAI(
  stock: string,
  featherlessApiKey: string,
  finnhubProfile?: CompanyProfile | null,
): Promise<CompanyInfo> {
  const context = finnhubProfile
    ? `Known facts: Company name "${finnhubProfile.companyName}", industry: ${finnhubProfile.industry || 'unknown'}, exchange: ${finnhubProfile.exchange || 'unknown'}, country: ${finnhubProfile.country || 'unknown'}. ${finnhubProfile.marketContext}`
    : `Ticker symbol: ${stock}.`;

  const aiRes = await fetch('https://api.featherless.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${featherlessApiKey}`,
    },
    body: JSON.stringify({
      model: 'Qwen/Qwen2.5-7B-Instruct',
      max_tokens: 500,
      messages: [{
        role: 'user',
        content: `You are a financial research assistant. ${context}

Write a detailed company overview for investors (5-6 sentences). Cover: what the company does, its main products/services, industry position, and why it matters to investors.

Respond in JSON only: {"companyName":"Full legal company name","overview":"5-6 sentence paragraph"}`,
      }],
    }),
  });

  const aiData = await aiRes.json();
  const raw = aiData.choices?.[0]?.message?.content || '';
  const parsed = parseAiJson(raw);

  return {
    companyName: String(parsed?.companyName || finnhubProfile?.companyName || stock),
    overview: isUsableText(String(parsed?.overview || ''))
      ? String(parsed.overview)
      : isUsableText(raw)
        ? raw.replace(/```json\n?|\n?```/g, '').trim()
        : finnhubProfile?.overview || `${stock} is a publicly traded company active in global equity markets.`,
    industry: finnhubProfile?.industry,
    exchange: finnhubProfile?.exchange,
    country: finnhubProfile?.country,
    currentPrice: finnhubProfile?.currentPrice,
    priceChange: finnhubProfile?.priceChange,
  };
}

export async function buildCompanyInfo(
  stock: string,
  finnhubApiKey?: string,
  featherlessApiKey?: string,
): Promise<CompanyInfo | null> {
  const [profile, quote] = await Promise.all([
    finnhubApiKey ? fetchCompanyProfile(stock, finnhubApiKey) : Promise.resolve(null),
    fetchStockQuote(stock, finnhubApiKey),
  ]);

  if (featherlessApiKey) {
    const info = await generateCompanyInfoWithAI(stock, featherlessApiKey, profile);
    return withQuote(info, quote);
  }

  if (profile) {
    return withQuote(
      {
        companyName: profile.companyName,
        overview: profile.overview,
        industry: profile.industry,
        exchange: profile.exchange,
        country: profile.country,
        currentPrice: profile.currentPrice,
        priceChange: profile.priceChange,
      },
      quote,
    );
  }

  if (quote) {
    return {
      companyName: stock,
      overview: `${stock} is a publicly traded company listed on US equity markets.`,
      currentPrice: quote.currentPrice,
      priceChange: quote.priceChange,
    };
  }

  return null;
}

export async function analyzeStock(params: {
  stock: string;
  sourceName: string;
  featherlessApiKey: string;
  finnhubApiKey?: string;
}): Promise<StockAnalysis> {
  const { stock, sourceName, featherlessApiKey, finnhubApiKey } = params;
  const [profile, quote] = await Promise.all([
    finnhubApiKey ? fetchCompanyProfile(stock, finnhubApiKey) : Promise.resolve(null),
    fetchStockQuote(stock, finnhubApiKey),
  ]);
  const companyName = profile?.companyName || stock;

  const prompt = profile?.marketContext
    ? `You are a professional stock analyst using ${sourceName}. Analyze ${companyName} (${stock}). Market data: ${profile.marketContext}. Give a detailed investment rationale explaining WHY you recommend buying, holding, or selling. Cover fundamentals, growth outlook, risks, and competitive position. Respond in JSON only: {"recommendation":"BUY"|"HOLD"|"SELL","analysis":"5-7 detailed sentences WITHOUT starting with the recommendation word"}`
    : `You are a professional stock analyst using ${sourceName}. Analyze ${stock}. Give a detailed investment rationale. Respond in JSON only: {"recommendation":"BUY"|"HOLD"|"SELL","analysis":"5-7 detailed sentences WITHOUT starting with the recommendation word"}`;

  const aiRes = await fetch('https://api.featherless.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${featherlessApiKey}`,
    },
    body: JSON.stringify({
      model: 'Qwen/Qwen2.5-7B-Instruct',
      max_tokens: 700,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  const aiData = await aiRes.json();
  const raw = aiData.choices?.[0]?.message?.content || '';
  const priceHint = quote
    ? `Current price is $${quote.currentPrice.toFixed(2)}${quote.priceChange != null ? ` (${quote.priceChange >= 0 ? '+' : ''}${quote.priceChange.toFixed(2)}% today)` : ''}. `
    : '';
  const fallback = profile?.marketContext
    ? `${priceHint}${sourceName} view on ${companyName} (${stock}): ${profile.marketContext} Consider valuation, sector momentum, and risk tolerance before acting.`
    : `${priceHint}${sourceName} view on ${stock}: evaluate recent earnings, competitive position, and macro trends before investing.`;

  const { recommendation, analysis } = parseAiAnalysis(raw, fallback);

  return {
    stock,
    companyName: profile?.companyName,
    description: profile?.overview,
    currentPrice: quote?.currentPrice ?? profile?.currentPrice,
    priceChange: quote?.priceChange ?? profile?.priceChange,
    recommendation,
    analysis,
    source: sourceName,
    paidVia: `x402 on Algorand via ${sourceName}`,
    timestamp: new Date().toISOString(),
  };
}
