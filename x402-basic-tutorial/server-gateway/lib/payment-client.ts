import { x402Client, wrapFetchWithPayment, x402HTTPClient } from '@x402/fetch';
import { toClientAvmSigner, ALGORAND_TESTNET_CAIP2 } from '@x402/avm';
import { ExactAvmScheme } from '@x402/avm/exact/client';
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

export async function initPaymentClient(mnemonic: string): Promise<void> {
  const secretKey = await getSecretKeyFromMnemonic(mnemonic);
  const avmSigner = toClientAvmSigner(secretKey);
  payerAddress = avmSigner.address;
  const client = new x402Client();
  client.register(ALGORAND_TESTNET_CAIP2, new ExactAvmScheme(avmSigner));
  paymentClient = wrapFetchWithPayment(fetch, client);
  httpClient = new x402HTTPClient(client);
}

export function getPayerAddress(): string | undefined {
  return payerAddress;
}

export async function fetchWithOnChainPayment(
  source: SourceConfig,
  stock: string,
): Promise<{ analysis: StockAnalysis; payment: OnChainPayment }> {
  if (!paymentClient || !httpClient) {
    throw new Error('Payment client not initialized');
  }

  const url = `${source.url}/analyze?stock=${encodeURIComponent(stock)}`;
  const response = await paymentClient(url, { method: 'GET' });

  if (!response.ok) {
    throw new Error(`${source.name} returned ${response.status}`);
  }

  const analysis = (await response.json()) as StockAnalysis;
  const settlement = httpClient.getPaymentSettleResponse(name => response.headers.get(name));

  if (!settlement?.transaction) {
    throw new Error(`No on-chain transaction returned from ${source.name}. Payment may not have settled.`);
  }

  const payment: OnChainPayment = {
    source: source.name,
    serverUrl: source.url,
    serverPort: source.port,
    amount: source.price,
    transaction: settlement.transaction,
    explorerUrl: `https://testnet.explorer.algorand.org/tx/${settlement.transaction}`,
    payer: settlement.payer || payerAddress,
    network: settlement.network || 'Algorand Testnet',
  };

  return { analysis, payment };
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
    text: r.analysis,
    recommendation: r.recommendation,
  }));

  return { recommendation, sourceAnalyses };
}
