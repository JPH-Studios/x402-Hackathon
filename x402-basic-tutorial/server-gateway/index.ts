import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { buildCompanyInfo, fetchStockQuote } from './lib/analyze-stock.js';
import { computeTechnicalAnalysis, fetchChartSeries } from './lib/technical-analysis.js';
import {
  SOURCE_CONFIGS,
  aggregateAnalyses,
  fetchWithOnChainPayment,
  getPayerAddress,
  initPaymentClient,
  type OnChainPayment,
} from './lib/payment-client.js';

config();

const avmMnemonic = process.env.AVM_MNEMONIC;
const finnhubApiKey = process.env.FINNHUB_API_KEY;
const featherlessApiKey = process.env.FEATHERLESS_API_KEY;
const port = Number(process.env.PORT || 4020);
const frontendPath = join(dirname(fileURLToPath(import.meta.url)), '../frontend.html');

if (!avmMnemonic) {
  console.error('Missing AVM_MNEMONIC in .env');
  process.exit(1);
}

await initPaymentClient(avmMnemonic);

const app = new Hono();

app.use('*', async (c, next) => {
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
  c.header('Access-Control-Allow-Headers', '*');
  if (c.req.method === 'OPTIONS') return c.body(null, 204);
  await next();
});

app.get('/', c => c.html(readFileSync(frontendPath, 'utf8')));

app.get('/sources', c => c.json(SOURCE_CONFIGS));

app.get('/analyze', async c => {
  const stock = (c.req.query('stock') || '').trim().toUpperCase();
  const sourcesParam = c.req.query('sources') || '';

  if (!stock) {
    return c.json({ error: 'Stock ticker required' }, 400);
  }

  const selectedNames = sourcesParam
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (selectedNames.length === 0) {
    return c.json({ error: 'Select at least one data source' }, 400);
  }

  const selectedSources = SOURCE_CONFIGS.filter(s => selectedNames.includes(s.name));
  if (selectedSources.length === 0) {
    return c.json({ error: 'Unknown data sources' }, 400);
  }

  const company = await buildCompanyInfo(stock, finnhubApiKey, featherlessApiKey);
  const quote = await fetchStockQuote(stock, finnhubApiKey);
  const chartPromise = fetchChartSeries(stock, finnhubApiKey);
  if (!company && !quote) {
    return c.json({ error: `Unknown ticker "${stock}". Try a valid symbol like TSLA, AAPL, NVDA.` }, 404);
  }

  const payments: OnChainPayment[] = [];
  const analyses = [];

  for (const source of selectedSources) {
    try {
      console.log(`💳 x402 payment → ${source.name} ($${source.price.toFixed(2)}) at ${source.url}`);
      const { analysis, payment } = await fetchWithOnChainPayment(source, stock);
      console.log(`✅ On-chain tx: ${payment.transaction}`);
      analyses.push(analysis);
      payments.push(payment);
    } catch (error) {
      console.error(`Payment to ${source.name} failed:`, error);
      return c.json({
        error: `On-chain payment to ${source.name} failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }, 502);
    }
  }

  const aggregated = aggregateAnalyses(analyses);
  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const chart = await chartPromise;
  const technical = computeTechnicalAnalysis(chart['1Y'].candles);

  return c.json({
    stock,
    companyName: company?.companyName || analyses[0]?.companyName || stock,
    description: company?.overview || `${stock} is a publicly traded company.`,
    industry: company?.industry,
    exchange: company?.exchange,
    currentPrice: quote?.currentPrice ?? company?.currentPrice,
    priceChange: quote?.priceChange ?? company?.priceChange,
    recommendation: technical.recommendation,
    technical,
    chart,
    aiSourceRecommendation: aggregated.recommendation,
    sourceAnalyses: aggregated.sourceAnalyses,
    sources: selectedNames,
    payments,
    totalPaid,
    payerAddress: getPayerAddress(),
    paidVia: 'x402 on Algorand Testnet',
    timestamp: new Date().toISOString(),
  });
});

serve({ fetch: app.fetch, port }, () => {
  console.log(`Gateway + Frontend → http://localhost:${port}`);
  console.log('Each selected source triggers a separate on-chain x402 payment.');
});
