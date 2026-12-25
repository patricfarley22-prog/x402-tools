# Patric's x402 Tools

[![x402-tools MCP server](https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools/badges/card.svg)](https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools)

Paid crypto data APIs for AI agents. Each paid request costs a few cents of native USDC on Base mainnet. Unpaid calls return HTTP 402 with x402 v2 payment instructions.

Glama listing: [https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools](https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools)

Live storefront: [https://x402-tools.onrender.com](https://x402-tools.onrender.com)

Browsers hitting `GET /` get a dark-mode HTML dashboard. Machines keep the JSON catalog with `Accept: application/json` or `?format=json`.

Agent discovery:
- [https://x402-tools.onrender.com/llms.txt](https://x402-tools.onrender.com/llms.txt)
- [https://x402-tools.onrender.com/openapi.json](https://x402-tools.onrender.com/openapi.json)
- [https://x402-tools.onrender.com/.well-known/x402](https://x402-tools.onrender.com/.well-known/x402)
- [https://x402-tools.onrender.com/.well-known/x402.json](https://x402-tools.onrender.com/.well-known/x402.json)
- [https://x402-tools.onrender.com/health](https://x402-tools.onrender.com/health)
- [https://x402-tools.onrender.com/stats](https://x402-tools.onrender.com/stats)

## Use in Cursor / Claude Desktop / Any AI Agent (1 Command)

Plug all 13 paid endpoints plus free `/preview` into Cursor, Claude Desktop, Windsurf, or any MCP client. The package is published on npm as `x402-tools`.

```bash
npx -y x402-tools
```

Free `x402_preview` works immediately with zero wallet or key. Paid tools (`x402_report`, `x402_safety`, `x402_price`, `x402_wallet`, `x402_gas`, `x402_dex`, `x402_dex_trending`, `x402_dex_liquidity`, `x402_dex_new_pairs`, `x402_bundle`, `x402_audit`, `x402_launches`, `x402_deep_audit`) return the live `402` payment requirements until you set `X402_BUYER_PRIVATE_KEY` (or `BUYER_PRIVATE_KEY`). With a Base wallet key that holds native USDC, the MCP server pays the x402 v2 challenge and returns JSON.

Cursor / Claude Desktop / Windsurf MCP config:

```json
{
  "mcpServers": {
    "x402-tools": {
      "command": "npx",
      "args": ["-y", "x402-tools"],
      "env": {
        "X402_BUYER_PRIVATE_KEY": "0xYOUR_BASE_WALLET_PRIVATE_KEY"
      }
    }
  }
}
```

Omit `env` to try the free preview first. Never commit the private key.

Local checkout:

```bash
node mcp/server.mjs
node examples/quickstart.mjs
```

The quickstart hits free `GET /preview`, lists all 13 paid routes from `GET /.well-known/x402`, and optionally pays `GET /price?symbol=ETH` when `BUYER_PRIVATE_KEY` is set.

## Payment setup

| Setting | Value |
| --- | --- |
| Protocol | x402 v2 |
| Scheme | `exact` |
| Network | Base mainnet (`eip155:8453`) |
| Asset | Native USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Facilitator | Coinbase CDP Facilitator (primary when `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` are set). PayAI [https://facilitator.payai.network](https://facilitator.payai.network) is the fallback, and the only facilitator when those variables are unset. |
| Atomic units | `$0.002` = `2000`, `$0.01` = `10000`, `$0.02` = `20000`, `$0.03` = `30000`, `$0.05` = `50000` |

Unpaid paid-route calls return HTTP 402. The `payment-required` header contains x402 v2 payment requirements. A retry of the same GET with the x402 payment header returns JSON. Paid routes advertise an `https://x402-tools.onrender.com/...` resource URL and `@x402/extensions/bazaar` discovery metadata.

CDP credentials are read only from the environment:

| Variable | Purpose |
| --- | --- |
| `CDP_API_KEY_ID` | Coinbase CDP API key ID for the CDP Facilitator |
| `CDP_API_KEY_SECRET` | Coinbase CDP API key secret for the CDP Facilitator |

Copy [`.env.example`](./.env.example) and fill in values locally or on Render. Never commit `.env`, never hardcode keys, and never log key values. When both variables are non-empty, Base mainnet `exact` payments settle through the CDP Facilitator first, with PayAI as fallback. When either variable is missing or empty, settlement uses PayAI only.

## Coinbase CDP Bazaar and Agentic.Market

Each paid route declares `extensions.bazaar` metadata: HTTP method, path, query schema, output schema and example, price, and a factual description of 500 characters or fewer. After the CDP Facilitator settles a payment for a route, Coinbase can index that route in the CDP Bazaar and Agentic.Market catalogs. PayAI Bazaar indexing continues to use the same discovery metadata.

All market and safety data comes from free public APIs: DefiLlama, GoPlus, DexScreener, GeckoTerminal, RugCheck, and public JSON-RPC. No paid API keys are required.

Upstream calls use a zero-dependency in-memory TTL cache capped at 750 entries with LRU eviction, in-flight request deduplication, and stale fallback on later upstream errors. Every upstream TTL is in the 60–300 second range. Live price, gas, DEX, trending, and new-pair data stay cached for 60 seconds. Token safety, liquidity, audit, wallet, and launch data stay cached for 180–300 seconds. Error responses, timeouts, and 4xx/5xx upstreams are never stored. Cached JSON responses include `X-Cache: HIT` or `X-Cache: MISS`. `GET /stats` reports cache hit/miss counters. `/preview` and paid endpoints are bounded to 12 seconds so a slow API cannot hang the caller.

## Paid endpoints

| Route | Price | Query parameters |
| --- | --- | --- |
| `GET /report` | `$0.01` | none |
| `GET /safety` | `$0.02` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|robinhood`, `address=0x...` |
| `GET /price` | `$0.002` | `symbol=ETH` **or** `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|solana` and `address` |
| `GET /wallet` | `$0.02` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon`, `address=0x...` |
| `GET /gas` | `$0.002` | optional `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|all` (default `base`) |
| `GET /dex` | `$0.01` | `address=<tokenAddress>` **or** `q=<query>`, optional `chain=base\|solana\|ethereum\|bsc\|arbitrum\|polygon` |
| `GET /dex/trending` | `$0.01` | optional `chain=base\|solana\|ethereum\|all` (default `all`), `limit=10` (max `25`) |
| `GET /dex/liquidity` | `$0.02` | `token=<address>` **or** `address=<tokenAddress>`, optional `chain=base\|solana\|ethereum`, optional `tradeSizeUsd=1000` |
| `GET /dex/new-pairs` | `$0.02` | optional `chain=base\|solana\|ethereum\|all` (default `all`), `minLiquidityUsd=5000`, `limit=10` (max `25`) |
| `GET /bundle` | `$0.03` | `address=<tokenAddress>`, optional `chain=base` (default `base`) |
| `GET /audit` | `$0.03` | `token=<address>`, optional `chain=base\|solana` (auto-detects `0x` vs Solana mint) |
| `GET /launches` | `$0.02` | optional `chain=base\|solana\|all`, `minLiquidity=10000` |
| `GET /deep-audit` | `$0.05` | `token=<address>` (or `address=`), optional `chain=base\|solana\|ethereum\|bsc\|arbitrum\|polygon` |

### `/report`

Launchpad fee leaderboard from DefiLlama: top 15 launchpads by 7-day fees, market share, biggest 7-day gainers, and Robinhood Chain launchpads.

### `/safety`

Coin safety screen from GoPlus plus a holder/liquidity filter. Returns `PASS`, `CAUTION`, or `SKIP` with honeypot, tax, top-10 holder, dev wallet, and locked-liquidity reasons.

### `/price`

USD price lookup by ticker or by chain + token address. Uses DefiLlama Coins, with DexScreener as fallback. Includes 24h change, liquidity, and volume when available.

### `/wallet`

Wallet security screen from GoPlus Address Security. Returns `CLEAN`, `CAUTION`, or `FLAGGED`.

### `/gas`

EVM gas snapshot from public RPC plus DefiLlama native-token prices. Returns gwei and estimated USD cost of a transfer and a swap.

### `/dex`

Live DexScreener pool snapshot. Returns the top pools sorted by liquidity, each with `liquidityUsd`, `volume24hUsd`, `txns24h` (`buys`, `sells`, `buySellRatio`), `priceUsd`, `priceChange24hPct`, `fdv`, `marketCap`, `dexId`, `pairAddress`, and `url`.

### `/dex/trending`

Top surging DEX pairs ranked by 24h/1h volume and transaction activity. Uses GeckoTerminal public trending pools, with DexScreener as fallback. Returns pair address, token symbol/address, chain, DEX, price USD, 24h/1h volume, liquidity USD, price change %, and buy/sell tx counts.

### `/dex/liquidity`

Aggregated liquidity depth for one token across DEX pools. Accepts `token` or `address`. Returns total liquidity USD, top pools, liquidity concentration in the top pool, 1h and 24h buy/sell ratios, and a constant-product slippage/price-impact heuristic for `tradeSizeUsd`.

### `/dex/new-pairs`

Freshly created DEX pools from GeckoTerminal new-pool feeds, with DexScreener as fallback. Returns pair age, liquidity USD, initial volume, buy/sell counts, and basic risk flags such as low liquidity and extreme buy/sell skew.

### `/bundle`

One-call pre-trade pack. Runs price lookup, GoPlus token safety, DexScreener pool liquidity/volume, and an EVM gas estimate in parallel. A single upstream failure is reported on that section only; the rest of the JSON object still returns.

### `/audit`

One-shot Solana + Base token safety/rug audit. Combines DexScreener pair, liquidity, volume, price, and age with GoPlus Token Security on Base or RugCheck on Solana. Returns a plain-language risk summary, mint/freeze authority or honeypot/tax flags, liquidity, top-holder concentration when available, and an overall risk level.

### `/launches`

Pre-screened fresh Base and Solana token launches and active boosted pairs from DexScreener. Returns cleaned pair age, liquidity, 24h volume, buy/sell ratio, and quick safety flags.

### `/deep-audit`

Composite paid audit for agents. Runs token safety, DEX liquidity/volume/pair health, live price/market metrics, and holder/launch signals in parallel. Returns a top-level `verdict`, `riskScore`, `riskFlags`, and `summary`, plus structured sub-sections. If one optional upstream times out, that section reports the error and the rest of the paid JSON still returns. If core safety and market data are both unavailable, the route returns 5xx and x402 does not settle.

## Free endpoints

| Route | Purpose |
| --- | --- |
| `GET /` | HTML storefront dashboard for browsers. JSON catalog when `Accept: application/json` or `?format=json` |
| `GET /preview` | Top 3 launchpads from the fee report |
| `GET /health` | Local liveness JSON: `ok`, `uptimeSeconds`, `version`, `paidRoutes: 13`, facilitator names, and in-memory cache status. Does not call upstream APIs and does not include secrets |
| `GET /check` | Self-test that all 13 paid routes return 402 and `/llms.txt` is served |
| `GET /llms.txt` | Machine-readable discovery file (`text/plain; charset=utf-8`) |
| `GET /openapi.json` | OpenAPI 3.1 spec covering every free and paid route, pricing, and `402` payment headers |
| `GET /.well-known/x402` | x402 discovery document listing all 13 paid endpoints, facilitator, network, `payTo`, and Bazaar discovery metadata |
| `GET /.well-known/x402.json` | Same discovery document as `/.well-known/x402` (`.json` alias for crawlers) |
| `GET /stats` | In-memory since-boot unpaid-vs-paid funnel counters, unique payer counts (`allTime`, `last7d`), repeat payers, paid calls per route, cache hit/miss stats, `uptimeSeconds`, and rolling request plus paid-call latency `p50Ms` / `p95Ms`. No payer addresses, PII, IP addresses, or secrets. On Render free tier these stats reset when the instance restarts or spins down |
| `GET /logo.png` | 512×512 service logo |
| `GET /favicon.ico` | Favicon |
| `GET /bazaar-status` | PayAI Bazaar listing count for this service's `payTo` address |

## curl examples

Unpaid paid routes return HTTP 402:

```bash
curl -i "https://x402-tools.onrender.com/report"
curl -i "https://x402-tools.onrender.com/safety?chain=base&address=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
curl -i "https://x402-tools.onrender.com/price?symbol=ETH"
curl -i "https://x402-tools.onrender.com/price?chain=base&address=0x4200000000000000000000000000000000000006"
curl -i "https://x402-tools.onrender.com/wallet?chain=base&address=0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb"
curl -i "https://x402-tools.onrender.com/gas?chain=base"
curl -i "https://x402-tools.onrender.com/dex?address=0x4200000000000000000000000000000000000006&chain=base"
curl -i "https://x402-tools.onrender.com/dex?q=WETH&chain=base"
curl -i "https://x402-tools.onrender.com/dex/trending?chain=all&limit=10"
curl -i "https://x402-tools.onrender.com/dex/liquidity?token=0x4200000000000000000000000000000000000006&chain=base&tradeSizeUsd=1000"
curl -i "https://x402-tools.onrender.com/dex/new-pairs?chain=all&minLiquidityUsd=5000&limit=10"
curl -i "https://x402-tools.onrender.com/bundle?address=0x4200000000000000000000000000000000000006&chain=base"
curl -i "https://x402-tools.onrender.com/audit?token=0x4200000000000000000000000000000000000006&chain=base"
curl -i "https://x402-tools.onrender.com/launches?chain=all&minLiquidity=10000"
curl -i "https://x402-tools.onrender.com/deep-audit?token=0x4200000000000000000000000000000000000006&chain=base"
```

Free routes:

```bash
curl -s -H "Accept: application/json" "https://x402-tools.onrender.com/"
curl -s "https://x402-tools.onrender.com/?format=json"
curl -s "https://x402-tools.onrender.com/preview"
curl -s "https://x402-tools.onrender.com/health"
curl -s "https://x402-tools.onrender.com/check"
curl -s "https://x402-tools.onrender.com/llms.txt"
curl -s "https://x402-tools.onrender.com/openapi.json"
curl -s "https://x402-tools.onrender.com/.well-known/x402"
curl -s "https://x402-tools.onrender.com/.well-known/x402.json"
curl -s "https://x402-tools.onrender.com/stats"
curl -s "https://x402-tools.onrender.com/bazaar-status"
```

## PayAI Bazaar indexing

PayAI lists a resource after a buyer payment carries the bazaar discovery metadata. From a local checkout, index all 13 paid routes with one command:

```bash
BUYER_PRIVATE_KEY=0x... node scripts/index-bazaar.mjs
```

Use a Base wallet that holds at least ~$0.30 USDC. The 13 routes cost $0.244 USDC total and settle to `payTo` `0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb`. Optional: `--base-url https://x402-tools.onrender.com`. Never commit `BUYER_PRIVATE_KEY`.

## Local run

```bash
npm install
npm start
npm test
npm run quickstart
npm run mcp
```

The server listens on `PORT` (default `4021`) and binds `0.0.0.0`. `payto.txt` holds the public Base wallet that receives USDC. Optional CDP Facilitator credentials come from `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET`. Never put a private key, seed phrase, or CDP API secret in this repo.

Open `http://localhost:4021/` in a browser for the HTML dashboard, or `http://localhost:4021/?format=json` for the machine catalog.

## License

MIT. See [LICENSE](./LICENSE).

Market and safety data only. Not financial advice.
