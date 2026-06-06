import { config } from 'dotenv';
import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { toClientAvmSigner, ALGORAND_TESTNET_CAIP2 } from '@x402/avm';
import { ExactAvmScheme } from '@x402/avm/exact/client';
import { AlgorandClient } from '@algorandfoundation/algokit-utils/algorand-client';
import {
  ed25519SigningKeyFromWrappedSecret,
  type WrappedEd25519Seed,
} from '@algorandfoundation/algokit-utils/crypto';
import { seedFromMnemonic } from '@algorandfoundation/algokit-utils/algo25';

config();

const avmMnemonic = process.env.AVM_MNEMONIC as string;
const stock = process.argv[2] || 'AAPL';
const url = `http://localhost:4021/analyze?stock=${stock}`; // Bloomberg Terminal ($0.05)

async function main(): Promise<void> {
  const secretKey = await getSecretKeyFromMnemonic(avmMnemonic);
  const avmSigner = toClientAvmSigner(secretKey);
  const algodServer = (process.env.ALGOD_URL || 'https://testnet-api.algonode.cloud').replace(/\/$/, '');
  const algodToken = process.env.ALGOD_TOKEN?.trim();
  const client = new x402Client();
  client.register(
    ALGORAND_TESTNET_CAIP2,
    new ExactAvmScheme(avmSigner, {
      algorandClient: AlgorandClient.fromConfig({
        algodConfig: {
          server: algodServer,
          token: algodToken ? algodToken : { 'X-Algo-API-Token': '' },
        },
      }),
    }),
  );

  console.log(`\n🔍 Analyzing ${stock}...`);
  console.log(`💳 Paying $0.05 via x402 on Algorand...\n`);

  const fetchWithPayment = wrapFetchWithPayment(fetch, client);
  const response = await fetchWithPayment(url, { method: 'GET' });

  if (response.ok) {
    const data = await response.json();
    console.log(`📈 Stock: ${data.stock}`);
    console.log(`🎯 Recommendation: ${data.recommendation}`);
    console.log(`\n📊 Analysis:\n${data.analysis}`);
    console.log(`\n✅ Paid via: ${data.paidVia}`);
    console.log(`📰 Sources: ${data.sources.join(', ')}`);
  } else {
    console.log('Payment failed:', response.status);
  }
}

async function getSecretKeyFromMnemonic(avmMnemonic: string): Promise<string> {
  const seed = seedFromMnemonic(avmMnemonic);
  const seedCopy = new Uint8Array(seed);
  const wrappedSeed: WrappedEd25519Seed = {
    unwrapEd25519Seed: async () => seed,
    wrapEd25519Seed: async () => { },
  };
  const wrappedSecret = await ed25519SigningKeyFromWrappedSecret(wrappedSeed);
  return Buffer.concat([Buffer.from(seedCopy), Buffer.from(wrappedSecret.ed25519Pubkey)]).toString('base64');
}

main().catch(console.error);