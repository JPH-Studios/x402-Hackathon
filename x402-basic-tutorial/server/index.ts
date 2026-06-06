import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { paymentMiddleware } from '@x402/hono';
import { x402ResourceServer, HTTPFacilitatorClient } from '@x402/core/server';
import { ExactAvmScheme } from '@x402/avm/exact/server';
import { ALGORAND_TESTNET_CAIP2, USDC_TESTNET_ASA_ID } from '@x402/avm';
import type { Context } from 'hono';

config();

const avmAddress = process.env.AVM_ADDRESS;
const facilitatorUrl = process.env.FACILITATOR_URL;
const featherlessApiKey = process.env.FEATHERLESS_API_KEY;
const finnhubApiKey = process.env.FINNHUB_API_KEY;

if (!avmAddress || !facilitatorUrl || !featherlessApiKey) {
  console.error('Missing environment variables');
  process.exit(1);
}

const facilitatorClient = new HTTPFacilitatorClient({ url: facilitatorUrl });
const server = new x402ResourceServer(facilitatorClient);
const avmServerScheme = new ExactAvmScheme();
server.register(ALGORAND_TESTNET_CAIP2, avmServerScheme);

const app = new Hono();
const frontendPath = join(dirname(fileURLToPath(import.meta.url)), '../frontend.html');

async function analyzeStock(c: Context) {
  const stock = c.req.query('stock') || 'TSLA';
  const sources = c.req.query('sources') || 'Bloomberg Terminal';

  let marketContext = '';

  // Fetch real data from Finnhub if key available
  if (finnhubApiKey) {
    try {
      const [quoteRes, newsRes] = await Promise.all([
        fetch(`https://finnhub.io/api/v1/quote?symbol=${stock}&token=${finnhubApiKey}`),
        fetch(`https://finnhub.io/api/v1/company-news?symbol=${stock}&from=2024-01-01&to=2025-12-31&token=${finnhubApiKey}`)
      ]);

      const quote = await quoteRes.json();
      const news = await newsRes.json();

      if (quote.c) {
        marketContext += `Current price: $${quote.c}, Change: ${quote.dp?.toFixed(2)}%, High: $${quote.h}, Low: $${quote.l}. `;
      }

      if (Array.isArray(news) && news.length > 0) {
        const headlines = news.slice(0, 3).map((n: { headline: string }) => n.headline).join('. ');
        marketContext += `Recent news: ${headlines}`;
      }
    } catch {
      console.log('Finnhub fetch failed, using AI knowledge only');
    }
  }

  const prompt = marketContext
    ? `You are a professional stock analyst. Analyze ${stock} stock using data from ${sources}. Market data: ${marketContext}. Give a BUY, HOLD, or SELL recommendation. Start with one of these three words, then explain in 3-4 sentences.`
    : `You are a professional stock analyst. Analyze ${stock} stock (data sourced from ${sources}). Give a BUY, HOLD, or SELL recommendation based on fundamentals and market conditions. Start with BUY, HOLD, or SELL, then explain in 3-4 sentences.`;

  const aiRes = await fetch('https://api.featherless.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${featherlessApiKey}`,
    },
    body: JSON.stringify({
      model: 'Qwen/Qwen2.5-7B-Instruct',
      max_tokens: 500,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  const aiData = await aiRes.json();
  const analysis = aiData.choices?.[0]?.message?.content || 'Analysis unavailable.';
  const upper = analysis.toUpperCase();
  const recommendation = upper.startsWith('BUY') ? 'BUY' : upper.startsWith('SELL') ? 'SELL' : 'HOLD';

  return c.json({
    stock,
    recommendation,
    analysis,
    sources: sources.split(',').map((s: string) => s.trim()),
    paidVia: 'x402 on Algorand',
    timestamp: new Date().toISOString(),
  });
}

// CORS
app.use('*', async (c, next) => {
  if (c.req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      },
    });
  }
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
  c.header('Access-Control-Allow-Headers', '*');
  await next();
});

app.get('/', c => c.html(readFileSync(frontendPath, 'utf8')));

// Browser UI route — no x402 payment (browsers can't sign Algorand txs here)
app.get('/analyze/demo', async c => {
  try {
    return await analyzeStock(c);
  } catch (error) {
    console.error('Error:', error);
    return c.json({ error: 'Analysis failed' }, 500);
  }
});

app.use(
  paymentMiddleware(
    {
      'GET /analyze': {
        accepts: [
          {
            scheme: 'exact',
            price: '$0.05',
            network: ALGORAND_TESTNET_CAIP2,
            payTo: avmAddress,
            extra: { asset: USDC_TESTNET_ASA_ID },
          },
        ],
        description: 'AI Stock Analysis — pay per request via x402',
      },
    },
    server,
  ),
);

app.get('/analyze', async c => {
  try {
    return await analyzeStock(c);
  } catch (error) {
    console.error('Error:', error);
    return c.json({ error: 'Analysis failed' }, 500);
  }
});

serve({ fetch: app.fetch, port: 4021 }, () => {
  console.log('Stock Analysis Server running at http://localhost:4021');
  console.log('Open the frontend at http://localhost:4021');
});
