import { AlgorandClient } from '@algorandfoundation/algokit-utils/algorand-client';
import type { ClientAvmConfig } from '@x402/avm';

export const DEFAULT_ALGOD_URL = 'https://testnet-api.algonode.cloud';

/**
 * AlgoNode returns 403 unless X-Algo-API-Token is present (even empty).
 * algokit-utils skips the header when token is "" — use object form instead.
 */
export function createAlgorandClient(): AlgorandClient {
  const server = (process.env.ALGOD_URL || DEFAULT_ALGOD_URL).replace(/\/$/, '');
  const token = process.env.ALGOD_TOKEN?.trim();
  return AlgorandClient.fromConfig({
    algodConfig: {
      server,
      token: token ? token : { 'X-Algo-API-Token': '' },
    },
  });
}

export function getAvmSchemeConfig(): ClientAvmConfig {
  return { algorandClient: createAlgorandClient() };
}

export async function verifyAlgodConnection(): Promise<void> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await createAlgorandClient().getSuggestedParams();
      return;
    } catch {
      // retry
    }
    if (attempt < 5) {
      await new Promise(resolve => setTimeout(resolve, 300 * attempt));
    }
  }

  const base = (process.env.ALGOD_URL || DEFAULT_ALGOD_URL).replace(/\/$/, '');
  console.warn(
    `⚠️  Algorand node ${base} did not respond (often temporary rate limiting). ` +
      'Gateway starts anyway — x402 payments will retry when you analyze.',
  );
}
