# Patric's x402 Tools

Paid crypto data APIs for AI agents. Each paid request costs a few cents of native USDC on Base mainnet. Unpaid calls return HTTP 402 with x402 v2 payment instructions.

Live storefront: [https://x402-tools.onrender.com](https://x402-tools.onrender.com)

Browsers hitting `GET /` get a dark-mode HTML dashboard. Machines keep the JSON catalog with `Accept: application/json` or `?format=json`.

Agent discovery: [https://x402-tools.onrender.com/llms.txt](https://x402-tools.onrender.com/llms.txt)

## Payment setup

| Setting | Value |
| --- | --- |
| Protocol | x402 v2 |
| Scheme | `exact` |
| Network | Base mainnet (`eip155:8453`) |
| Asset | Native USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Facilitator | [https://facilitator.payai.network](https://facilitator.payai.network) |
| Atomic units | `$0.01` = `10000`, `$0.02` = `20000`, `$0.03` = `30000` |

Call a paid route, read the `payment-required` header on the 402 response, pay, then retry the same GET with the x402 payment header. Paid routes advertise an `https://x402-tools.onrender.com/...` resource URL and `@x402/extensions/bazaar` discovery metadata.

All market and safety data comes from free public APIs: DefiLlama, GoPlus, DexScreener, and public JSON-RPC. No paid API keys are required.

## Paid endpoints

| Route | Price | Query parameters |
| --- | --- | --- |
| `GET /report` | `$0.01` | none |
| `GET /safety` | `$0.02` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|robinhood`, `address=0x...` |
| `GET /price` | `$0.01` | `symbol=ETH` **or** `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|solana` and `address` |
| `GET /wallet` | `$0.02` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon`, `address=0x...` |
| `GET /gas` | `$0.01` | optional `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|all` (default `base`) |
| `GET /dex` | `$0.01` | `address=<tokenAddress>` **or** `q=<query>`, optional `chain=base\|solana\|ethereum\|bsc\|arbitrum\|polygon` |
| `GET /bundle` | `$0.03` | `address=<tokenAddress>`, optional `chain=base` (default `base`) |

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

### `/bundle`

One-call pre-trade pack. Runs price lookup, GoPlus token safety, DexScreener pool liquidity/volume, and an EVM gas estimate in parallel. A single upstream failure is reported on that section only; the rest of the JSON object still returns.

## Free endpoints

| Route | Purpose |
| --- | --- |
| `GET /` | HTML storefront dashboard for browsers. JSON catalog when `Accept: application/json` or `?format=json` |
| `GET /preview` | Top 3 launchpads from the fee report |
| `GET /check` | Self-test that all 7 paid routes return 402 and `/llms.txt` is served |
| `GET /llms.txt` | Machine-readable discovery file (`text/plain; charset=utf-8`) |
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
curl -i "https://x402-tools.onrender.com/bundle?address=0x4200000000000000000000000000000000000006&chain=base"
```

Free routes:

```bash
curl -s -H "Accept: application/json" "https://x402-tools.onrender.com/"
curl -s "https://x402-tools.onrender.com/?format=json"
curl -s "https://x402-tools.onrender.com/preview"
curl -s "https://x402-tools.onrender.com/check"
curl -s "https://x402-tools.onrender.com/llms.txt"
curl -s "https://x402-tools.onrender.com/bazaar-status"
```

## PayAI Bazaar indexing

PayAI lists a resource after a buyer payment carries the bazaar discovery metadata. From a local checkout, index all 7 paid routes with one command:

```bash
BUYER_PRIVATE_KEY=0x... node scripts/index-bazaar.mjs
```

Use a Base wallet that holds at least ~$0.15 USDC. The 7 routes cost $0.11 USDC total and settle to `payTo` `0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb`. Optional: `--base-url https://x402-tools.onrender.com`. Never commit `BUYER_PRIVATE_KEY`.

## Local run

```bash
npm install
npm start
```

The server listens on `PORT` (default `4021`). `payto.txt` holds the public Base wallet that receives USDC. Never put a private key or seed phrase in this repo.

Open `http://localhost:4021/` in a browser for the HTML dashboard, or `http://localhost:4021/?format=json` for the machine catalog.

Market and safety data only. Not financial advice.
