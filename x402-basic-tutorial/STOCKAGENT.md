# StockAgent — Multi-Source x402 Architecture

Each data source is a **separate x402 server**. Selecting multiple sources triggers **multiple on-chain Algorand transactions** — one per server.

## Servers

| Folder | Source | Port | Price |
|--------|--------|------|-------|
| `server-bloomberg` | Bloomberg Terminal | 4021 | $0.05 |
| `server-polygon` | Polygon.io | 4022 | $0.03 |
| `server-refinitiv` | Refinitiv | 4023 | $0.04 |
| `server-morningstar` | Morningstar | 4024 | $0.02 |
| `server-gateway` | Frontend + payment orchestrator | 4020 | — |

All source servers use Finnhub internally (one real data source). Each server has its own x402 price for visible, separate on-chain payments.

## Quick Start

1. Copy `.env` files:
   - `server/.env` → each `server-*/` folder (AVM_ADDRESS, FACILITATOR_URL, FEATHERLESS_API_KEY, FINNHUB_API_KEY)
   - `client/.env` → `server-gateway/.env` (AVM_MNEMONIC for paying)

2. Install once (shared workspace — **not** per folder):
   ```bash
   cd x402-basic-tutorial
   pnpm install
   ./start-all.sh
   ```

   `start-all.sh` stops old processes on ports 4020–4024, installs deps once, then starts all servers.

3. Open **http://localhost:4020** — select sources, enter any ticker (TSLA, AAPL, …), analyze.

> **Note:** Do not commit `node_modules/` — each folder used to have its own copy (~140MB each). The pnpm workspace now shares one install at the project root.

## Flow

1. User selects sources in the frontend (e.g. Bloomberg + Polygon)
2. Gateway pays each source server via x402 (separate on-chain USDC txs)
3. Transaction IDs appear in the UI with Algorand explorer links
4. AI analysis is aggregated; BUY/HOLD/SELL shown prominently

## CLI (single source)

```bash
cd client && pnpm start TSLA
```

Pays Bloomberg server directly via x402.
