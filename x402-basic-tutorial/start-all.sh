#!/bin/bash
ROOT="$(cd "$(dirname "$0")" && pwd)"
PORTS=(4020 4021 4022 4023 4024)
TSX="$ROOT/node_modules/.bin/tsx"

# Stop old instances
for port in "${PORTS[@]}"; do
  pids=$(lsof -t -i ":$port" 2>/dev/null || true)
  if [ -n "$pids" ]; then
    echo "Stopping process on port $port..."
    kill $pids 2>/dev/null || true
  fi
done
sleep 1

# Remove legacy standalone node_modules (pre-workspace copies cause pnpm conflicts)
for dir in server-bloomberg server-polygon server-refinitiv server-morningstar server-gateway; do
  if [ -f "$ROOT/$dir/pnpm-lock.yaml" ]; then
    rm -f "$ROOT/$dir/pnpm-lock.yaml"
  fi
done

echo "Installing dependencies (shared workspace, one install for all servers)..."
cd "$ROOT" && pnpm install --ignore-scripts

if [ ! -x "$TSX" ]; then
  echo "Error: tsx not found. Run: cd $ROOT && pnpm install"
  exit 1
fi

setup_env() {
  local dir="$1"
  if [ -f "$ROOT/server/.env" ]; then
    cp "$ROOT/server/.env" "$dir/.env"
  fi
}

setup_gateway_env() {
  local env_file="$ROOT/server-gateway/.env"
  touch "$env_file"
  if [ -f "$ROOT/client/.env" ] && ! grep -q AVM_MNEMONIC "$env_file" 2>/dev/null; then
    grep AVM_MNEMONIC "$ROOT/client/.env" >> "$env_file" 2>/dev/null || true
  fi
  if [ -f "$ROOT/server/.env" ]; then
    if ! grep -q FEATHERLESS "$env_file" 2>/dev/null; then
      grep FEATHERLESS "$ROOT/server/.env" >> "$env_file" 2>/dev/null || true
    fi
    if ! grep -q FINNHUB_API_KEY "$env_file" 2>/dev/null; then
      grep FINNHUB "$ROOT/server/.env" >> "$env_file" 2>/dev/null || true
    fi
  fi
  if ! grep -q EXPLORER_TX_URL "$env_file" 2>/dev/null; then
    echo 'EXPLORER_TX_URL=https://lora.algokit.io/testnet/transaction/{tx}' >> "$env_file"
  fi
  if ! grep -q '^PORT=' "$env_file" 2>/dev/null; then
    echo 'PORT=4020' >> "$env_file"
  fi
  if ! grep -q ALGOD_URL "$env_file" 2>/dev/null; then
    echo 'ALGOD_URL=https://testnet-api.algonode.cloud' >> "$env_file"
  fi
}

start_server() {
  local dir="$1"
  setup_env "$ROOT/$dir"
  echo "→ Starting $dir"
  (cd "$ROOT/$dir" && "$TSX" index.ts) &
  sleep 0.3
}

for dir in server-bloomberg server-polygon server-refinitiv server-morningstar; do
  start_server "$dir"
done

setup_gateway_env
echo "→ Starting server-gateway"
(cd "$ROOT/server-gateway" && "$TSX" index.ts) &

echo ""
echo "════════════════════════════════════════════"
echo "  StockAgent running"
echo "  Frontend:  http://localhost:4020"
echo "  Bloomberg:   http://localhost:4021  (\$0.05)"
echo "  Polygon:     http://localhost:4022  (\$0.03)"
echo "  Refinitiv:   http://localhost:4023  (\$0.04)"
echo "  Morningstar: http://localhost:4024  (\$0.02)"
echo "════════════════════════════════════════════"
echo "Each selected source = separate on-chain tx"
echo "Press Ctrl+C to stop all."

wait
