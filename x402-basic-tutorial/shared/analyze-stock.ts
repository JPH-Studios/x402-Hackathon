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

export async function fetchMarketContext(
  stock: string,
  finnhubApiKey: string | undefined,
): Promise<{ marketContext: string; companyName?: string; description?: string; currentPrice?: number; priceChange?: number }> {
  if (!finnhubApiKey) return { marketContext: '' };

  try {
    const [quoteRes, newsRes, profileRes] = await Promise.all([
      fetch(`https://finnhub.io/api/v1/quote?symbol=${stock}&token=${finnhubApiKey}`),
      fetch(`https://finnhub.io/api/v1/company-news?symbol=${stock}&from=2024-01-01&to=2026-12-31&token=${finnhubApiKey}`),
      fetch(`https://finnhub.io/api/v1/stock/profile2?symbol=${stock}&token=${finnhubApiKey}`),
    ]);

    const quote = await quoteRes.json();
    const news = await newsRes.json();
    const profile = await profileRes.json();

    let marketContext = '';
    if (quote.c) {
      marketContext += `Current price: $${quote.c}, Change: ${quote.dp?.toFixed(2)}%, High: $${quote.h}, Low: $${quote.l}. `;
    }
    if (Array.isArray(news) && news.length > 0) {
      const headlines = news.slice(0, 3).map((n: { headline: string }) => n.headline).join('. ');
      marketContext += `Recent news: ${headlines}`;
    }

    return {
      marketContext,
      companyName: profile.name,
      description: profile.finnhubIndustry
        ? `${profile.name} operates in ${profile.finnhubIndustry}. ${profile.weburl ? `Website: ${profile.weburl}.` : ''} Market cap: ${profile.marketCapitalization ? `$${profile.marketCapitalization}M` : 'N/A'}.`
        : profile.name,
      currentPrice: quote.c,
      priceChange: quote.dp,
    };
  } catch {
    return { marketContext: '' };
  }
}

export async function analyzeStock(params: {
  stock: string;
  sourceName: string;
  featherlessApiKey: string;
  finnhubApiKey?: string;
}): Promise<StockAnalysis> {
  const { stock, sourceName, featherlessApiKey, finnhubApiKey } = params;
  const { marketContext, companyName, description, currentPrice, priceChange } =
    await fetchMarketContext(stock, finnhubApiKey);

  const prompt = marketContext
    ? `You are a professional stock analyst using ${sourceName}. Analyze ${stock} stock. Market data: ${marketContext}. Respond in JSON only: {"recommendation":"BUY"|"HOLD"|"SELL","analysis":"2-3 sentence rationale WITHOUT repeating the recommendation word at the start"}`
    : `You are a professional stock analyst using ${sourceName}. Analyze ${stock} stock. Respond in JSON only: {"recommendation":"BUY"|"HOLD"|"SELL","analysis":"2-3 sentence rationale WITHOUT repeating the recommendation word at the start"}`;

  const aiRes = await fetch('https://api.featherless.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${featherlessApiKey}`,
    },
    body: JSON.stringify({
      model: 'Qwen/Qwen2.5-7B-Instruct',
      max_tokens: 400,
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
    companyName,
    description,
    currentPrice,
    priceChange,
    recommendation,
    analysis,
    source: sourceName,
    paidVia: `x402 on Algorand via ${sourceName}`,
    timestamp: new Date().toISOString(),
  };
}
