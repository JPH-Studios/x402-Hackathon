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
};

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
      currentPrice: quote.c || undefined,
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
  const raw = aiData.choices?.[0]?.message?.content || '{}';

  try {
    const parsed = JSON.parse(raw.replace(/```json\n?|\n?```/g, '').trim());
    return {
      companyName: parsed.companyName || finnhubProfile?.companyName || stock,
      overview: parsed.overview || raw,
      industry: finnhubProfile?.industry,
      exchange: finnhubProfile?.exchange,
      country: finnhubProfile?.country,
    };
  } catch {
    return {
      companyName: finnhubProfile?.companyName || stock,
      overview: raw.length > 50 ? raw : `${stock} is a publicly traded company active in global equity markets.`,
      industry: finnhubProfile?.industry,
      exchange: finnhubProfile?.exchange,
    };
  }
}

export async function buildCompanyInfo(
  stock: string,
  finnhubApiKey?: string,
  featherlessApiKey?: string,
): Promise<CompanyInfo | null> {
  const profile = finnhubApiKey ? await fetchCompanyProfile(stock, finnhubApiKey) : null;

  if (featherlessApiKey) {
    return generateCompanyInfoWithAI(stock, featherlessApiKey, profile);
  }

  if (profile) {
    return {
      companyName: profile.companyName,
      overview: profile.overview,
      industry: profile.industry,
      exchange: profile.exchange,
      country: profile.country,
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
  const profile = finnhubApiKey ? await fetchCompanyProfile(stock, finnhubApiKey) : null;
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
  const raw = aiData.choices?.[0]?.message?.content || '{}';

  let recommendation: 'BUY' | 'HOLD' | 'SELL' = 'HOLD';
  let analysis = 'Analysis unavailable.';

  try {
    const parsed = JSON.parse(raw.replace(/```json\n?|\n?```/g, '').trim());
    recommendation = parsed.recommendation || 'HOLD';
    analysis = parsed.analysis || raw;
  } catch {
    const upper = raw.toUpperCase();
    recommendation = upper.includes('BUY') ? 'BUY' : upper.includes('SELL') ? 'SELL' : 'HOLD';
    analysis = raw.replace(/^(BUY|HOLD|SELL)[\s:.-]*/i, '').trim() || raw;
  }

  return {
    stock,
    companyName: profile?.companyName,
    description: profile?.overview,
    currentPrice: profile?.currentPrice,
    priceChange: profile?.priceChange,
    recommendation,
    analysis,
    source: sourceName,
    paidVia: `x402 on Algorand via ${sourceName}`,
    timestamp: new Date().toISOString(),
  };
}
