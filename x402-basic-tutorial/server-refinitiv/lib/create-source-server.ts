import { config } from 'dotenv';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { paymentMiddleware } from '@x402/hono';
import { x402ResourceServer, HTTPFacilitatorClient } from '@x402/core/server';
import { ExactAvmScheme } from '@x402/avm/exact/server';
import { ALGORAND_TESTNET_CAIP2, USDC_TESTNET_ASA_ID } from '@x402/avm';
import { analyzeStock } from './analyze-stock.js';

export type SourceServerConfig = {
  sourceName: string;
  port: number;
  price: string;
  envPath?: string;
};

export function createSourceServer(serverConfig: SourceServerConfig): void {
  config({ path: serverConfig.envPath });

  const avmAddress = process.env.AVM_ADDRESS;
  const facilitatorUrl = process.env.FACILITATOR_URL;
  const featherlessApiKey = process.env.FEATHERLESS_API_KEY;
  const finnhubApiKey = process.env.FINNHUB_API_KEY;

  if (!avmAddress || !facilitatorUrl || !featherlessApiKey) {
    console.error(`[${serverConfig.sourceName}] Missing environment variables`);
    process.exit(1);
  }

  const facilitatorClient = new HTTPFacilitatorClient({ url: facilitatorUrl });
  const resourceServer = new x402ResourceServer(facilitatorClient);
  resourceServer.register(ALGORAND_TESTNET_CAIP2, new ExactAvmScheme());

  const app = new Hono();

  app.use('*', async (c, next) => {
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
    c.header('Access-Control-Allow-Headers', '*');
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    await next();
  });

  app.use(
    paymentMiddleware(
      {
        'GET /analyze': {
          accepts: [
            {
              scheme: 'exact',
              price: serverConfig.price,
              network: ALGORAND_TESTNET_CAIP2,
              payTo: avmAddress,
              extra: { asset: USDC_TESTNET_ASA_ID },
            },
          ],
          description: `${serverConfig.sourceName} — pay per request via x402`,
        },
      },
      resourceServer,
    ),
  );

  app.get('/health', c => c.json({ ok: true, source: serverConfig.sourceName, port: serverConfig.port }));

  app.get('/analyze', async c => {
    const stock = (c.req.query('stock') || 'TSLA').toUpperCase();
    try {
      const result = await analyzeStock({
        stock,
        sourceName: serverConfig.sourceName,
        featherlessApiKey,
        finnhubApiKey,
      });
      return c.json(result);
    } catch (error) {
      console.error(`[${serverConfig.sourceName}] Error:`, error);
      return c.json({ error: 'Analysis failed' }, 500);
    }
  });

  serve({ fetch: app.fetch, port: serverConfig.port }, () => {
    console.log(`[${serverConfig.sourceName}] x402 server → http://localhost:${serverConfig.port} (${serverConfig.price}/request)`);
  });
}
