import { x402Client, wrapFetchWithPayment, x402HTTPClient } from '@x402/fetch';
import { toClientAvmSigner, ALGORAND_TESTNET_CAIP2 } from '@x402/avm';
import { ExactAvmScheme } from '@x402/avm/exact/client';
import { getAvmSchemeConfig, verifyAlgodConnection } from './avm-config.js';
import {
  ed25519SigningKeyFromWrappedSecret,
  type WrappedEd25519Seed,
} from '@algorandfoundation/algokit-utils/crypto';
import { seedFromMnemonic } from '@algorandfoundation/algokit-utils/algo25';
import type { StockAnalysis } from './analyze-stock.js';

export type SourceConfig = {
  name: string;
  url: string;
  port: number;
  price: number;
};

export const SOURCE_CONFIGS: SourceConfig[] = [
  { name: 'Bloomberg Terminal', url: 'http://localhost:4021', port: 4021, price: 0.05 },
  { name: 'Polygon.io', url: 'http://localhost:4022', port: 4022, price: 0.03 },
  { name: 'Refinitiv', url: 'http://localhost:4023', port: 4023, price: 0.04 },
  { name: 'Morningstar', url: 'http://localhost:4024', port: 4024, price: 0.02 },
];

export type OnChainPayment = {
  source: string;
  serverUrl: string;
  serverPort: number;
  amount: number;
  transaction: string;
  explorerUrl: string;
  payer?: string;
  network: string;
};

export type SourceAnalysis = {
  source: string;
  text: string;
  recommendation: 'BUY' | 'HOLD' | 'SELL';
};

async function getSecretKeyFromMnemonic(avmMnemonic: string): Promise<string> {
  const seed = seedFromMnemonic(avmMnemonic);
  const seedCopy = new Uint8Array(seed);
  const wrappedSeed: WrappedEd25519Seed = {
    unwrapEd25519Seed: async () => seed,
    wrapEd25519Seed: async () => {},
  };
  const wrappedSecret = await ed25519SigningKeyFromWrappedSecret(wrappedSeed);
  return Buffer.concat([Buffer.from(seedCopy), Buffer.from(wrappedSecret.ed25519Pubkey)]).toString('base64');
}

let paymentClient: ReturnType<typeof wrapFetchWithPayment> | null = null;
let httpClient: x402HTTPClient | null = null;
let payerAddress: string | undefined;
let payerMnemonic: string | undefined;

async function buildPaymentClient(mnemonic: string): Promise<void> {
  const avmConfig = getAvmSchemeConfig();
  const secretKey = await getSecretKeyFromMnemonic(mnemonic);
  const avmSigner = toClientAvmSigner(secretKey);
  payerAddress = avmSigner.address;
  const client = new x402Client();
  client.register(ALGORAND_TESTNET_CAIP2, new ExactAvmScheme(avmSigner, avmConfig));
  paymentClient = wrapFetchWithPayment(fetch, client);
  httpClient = new x402HTTPClient(client);
}

export async function initPaymentClient(mnemonic: string): Promise<void> {
  payerMnemonic = mnemonic;
  await verifyAlgodConnection();
  await buildPaymentClient(mnemonic);
  console.log(`💰 Payer wallet: ${payerAddress}`);
  console.log(`🔗 Algod node: ${process.env.ALGOD_URL || 'https://testnet-api.algonode.cloud'}`);
}

export function getPayerAddress(): string | undefined {
  return payerAddress;
}

function sanitizeAnalysisText(text: string): string {
  const trimmed = text?.trim() || '';
  if (!trimmed || trimmed === '{}' || trimmed.length < 20) {
    return 'Detailed analysis is temporarily unavailable for this source.';
  }
  return trimmed;
}

export async function fetchWithOnChainPayment(
  source: SourceConfig,
  stock: string,
): Promise<{ analysis: StockAnalysis; payment: OnChainPayment }> {
  if (!paymentClient || !httpClient) {
    throw new Error('Payment client not initialized');
  }

  const url = `${source.url}/analyze?stock=${encodeURIComponent(stock)}`;
  let lastError: Error | undefined;

  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      if (attempt > 1 && payerMnemonic) {
        await new Promise(resolve => setTimeout(resolve, 400 * attempt));
        await buildPaymentClient(payerMnemonic);
      }

      const response = await paymentClient!(url, { method: 'GET' });

      if (!response.ok) {
        throw new Error(`${source.name} returned ${response.status}`);
      }

      const analysis = (await response.json()) as StockAnalysis;
      const settlement = httpClient!.getPaymentSettleResponse(name => response.headers.get(name));

      if (!settlement?.transaction) {
        throw new Error(`No on-chain transaction returned from ${source.name}. Payment may not have settled.`);
      }

      const explorerBase =
        process.env.EXPLORER_TX_URL || 'https://lora.algokit.io/testnet/transaction/{tx}';
      const explorerUrl = explorerBase.replace('{tx}', settlement.transaction);

      const payment: OnChainPayment = {
        source: source.name,
        serverUrl: source.url,
        serverPort: source.port,
        amount: source.price,
        transaction: settlement.transaction,
        explorerUrl,
        payer: settlement.payer || payerAddress,
        network: settlement.network || 'Algorand Testnet',
      };

      return { analysis, payment };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const isAlgod403 = lastError.message.includes('403') || lastError.message.includes('transactions/params');
      if (!isAlgod403 || attempt === 5) break;
    }
  }

  throw lastError ?? new Error(`Payment to ${source.name} failed`);
}

export function aggregateAnalyses(results: StockAnalysis[]): {
  recommendation: 'BUY' | 'HOLD' | 'SELL';
  sourceAnalyses: SourceAnalysis[];
} {
  const votes = { BUY: 0, HOLD: 0, SELL: 0 };
  for (const r of results) votes[r.recommendation]++;

  const recommendation = (Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0] ||
    'HOLD') as 'BUY' | 'HOLD' | 'SELL';

  const sourceAnalyses = results.map(r => ({
    source: r.source,
    text: sanitizeAnalysisText(r.analysis),
    recommendation: r.recommendation,
  }));

  return { recommendation, sourceAnalyses };
}
