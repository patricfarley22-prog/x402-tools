# Patric's x402 Tools

## Quick start in 60 seconds

`GET /pre-trade` returns `verdict_rating` (`LOW_RISK`, `ELEVATED_RISK`, `HIGH_RISK`, or `INSUFFICIENT_DATA`) and `can_sell`. A trading bot can skip a buy when the rating is `HIGH_RISK` or `can_sell` is `false`.

Copy-paste examples:

- Coinbase AgentKit: [`examples/agentkit.mjs`](./examples/agentkit.mjs)
- JavaScript with `@x402/fetch`: [`examples/javascript.mjs`](./examples/javascript.mjs)
- Python with the official `x402` client: [`examples/python.py`](./examples/python.py)
- Claude Desktop MCP: [`examples/mcp-claude-desktop.json`](./examples/mcp-claude-desktop.json)
- Cursor MCP: [`examples/mcp-cursor.json`](./examples/mcp-cursor.json)
- Other MCP apps: [`examples/mcp-remote.json`](./examples/mcp-remote.json)
- Vercel AI SDK: [`examples/ai-sdk.mjs`](./examples/ai-sdk.mjs)

Live service status: [https://x402-tools.onrender.com/status](https://x402-tools.onrender.com/status)
Live accuracy metrics: [https://x402-tools.onrender.com/metrics](https://x402-tools.onrender.com/metrics)
Terms: [https://x402-tools.onrender.com/terms](https://x402-tools.onrender.com/terms)

[![x402-tools MCP server](https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools/badges/card.svg)](https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools)

Paid crypto data APIs for AI agents. Each paid request costs a few cents of native USDC on Base mainnet. Unpaid calls return HTTP 402 with x402 v2 payment instructions. Paid retries accept `PAYMENT-SIGNATURE` (x402 v2) or `X-PAYMENT` (x402 v1).

Glama listing: [https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools](https://glama.ai/mcp/servers/patricfarley22-prog/x402-tools)

Live storefront: [https://x402-tools.onrender.com](https://x402-tools.onrender.com)

## Focus

`GET /pre-trade` is the flagship endpoint, with `GET /tx` as the companion transaction lookup. The original 15 paid routes keep their paths and prices. `GET /pre-trade/batch` is a $0.02 quick screen for 2 to 10 tokens. Full checks stay on `GET /pre-trade`. `GET /watch` costs $0.005 for up to 20 tokens. `GET /approval-check` costs $0.005. `GET /insider-check` costs $0.04 and has no free trial.

Browsers hitting `GET /` get a dark-mode HTML dashboard. Machines keep the JSON catalog with `Accept: application/json` or `?format=json`.

Agent discovery:
- [https://x402-tools.onrender.com/llms.txt](https://x402-tools.onrender.com/llms.txt)
- [https://x402-tools.onrender.com/openapi.json](https://x402-tools.onrender.com/openapi.json)
- [https://x402-tools.onrender.com/.well-known/x402](https://x402-tools.onrender.com/.well-known/x402)
- [https://x402-tools.onrender.com/.well-known/x402.json](https://x402-tools.onrender.com/.well-known/x402.json)
- [https://x402-tools.onrender.com/.well-known/agent.json](https://x402-tools.onrender.com/.well-known/agent.json)
- [https://x402-tools.onrender.com/mcp](https://x402-tools.onrender.com/mcp)
- [https://x402-tools.onrender.com/health](https://x402-tools.onrender.com/health)
- [https://x402-tools.onrender.com/status](https://x402-tools.onrender.com/status)
- [https://x402-tools.onrender.com/status.json](https://x402-tools.onrender.com/status.json)
- [https://x402-tools.onrender.com/stats](https://x402-tools.onrender.com/stats)
- [https://x402-tools.onrender.com/metrics](https://x402-tools.onrender.com/metrics)
- [https://x402-tools.onrender.com/metrics.json](https://x402-tools.onrender.com/metrics.json)

## 30-second install

Plug all 19 paid endpoints plus free `/preview` into Cursor, Claude Desktop, Windsurf, or any MCP client. The package is published on npm as `x402-tools`.

```bash
npx -y x402-tools
```

Free `x402_preview` works immediately with zero wallet or key. Paid tools (`x402_report`, `x402_safety`, `x402_price`, `x402_wallet`, `x402_gas`, `x402_dex`, `x402_dex_trending`, `x402_dex_liquidity`, `x402_dex_new_pairs`, `x402_bundle`, `x402_audit`, `x402_launches`, `x402_deep_audit`, `x402_pre_trade`, `x402_tx`) return the live `402` payment requirements until you set `X402_BUYER_PRIVATE_KEY` (or `BUYER_PRIVATE_KEY`). With a Base wallet key that holds native USDC, the MCP server pays the x402 v2 challenge and returns JSON.

### Claude Desktop

Copy into `claude_desktop_config.json`:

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

### Cursor

Copy into `.cursor/mcp.json`:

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

### Remote MCP (zero install)

Connect Claude, Cursor, Glama, or any Streamable HTTP MCP client to one URL:

`https://x402-tools.onrender.com/mcp`

Cursor `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "x402-tools": {
      "url": "https://x402-tools.onrender.com/mcp"
    }
  }
}
```

Claude Desktop:

```json
{
  "mcpServers": {
    "x402-tools": {
      "type": "http",
      "url": "https://x402-tools.onrender.com/mcp"
    }
  }
}
```

Free remote tools: `list_routes`, `check_health`, `pre_trade_trial`. Paid catalog tools return x402 payment terms and the route URL unless `X-PAYMENT` or `PAYMENT-SIGNATURE` is forwarded.

`x402-tools` and `x402-tools-agentkit` are independent, unofficial third-party tools compatible with AgentKit, MCP, and A2A. They are not affiliated with, sponsored by, or endorsed by Coinbase, Anthropic, or Google.

### Free `/pre-trade` trial

`GET /pre-trade?trial=true` (or header `X-Trial: true`) returns the same JSON payload as paid `/pre-trade`, including `verdict.rating` of `LOW_RISK`, `ELEVATED_RISK`, `HIGH_RISK`, or `INSUFFICIENT_DATA`. Limit: 3 calls per client IP per UTC day. Client IPs are stored only as salted SHA-256 hashes in an ephemeral in-memory map. Trial responses include `trial: { remaining, limit: 3, resetUtc }` and `paid_check_includes`. Free `GET /preview` also returns `paid_check_includes`. After the quota is exhausted the route returns standard HTTP 402 with `trialExhausted: true`. Default unpaid `GET /pre-trade` without `trial=true` stays HTTP 402 so x402 clients and CDP Bazaar validation keep working. Trial quota tracking does not apply to paying calls. `GET /stats` includes a `funnel` with `last_7d` and `last_30d` counts split into `outside`, `self_test`, and `verification`. Paying-wallet counts come from Base USDC transfers into `payTo`, using `data/funnel.json` plus newer on-chain transfers.

### Node.js paid call with `@x402/fetch`

Minimal paid GET against `/pre-trade`. The same client also works for `/price`. This snippet uses the public `@x402/fetch` and `@x402/evm` packages. It is not a Coinbase product listing.

```js
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const account = privateKeyToAccount(process.env.BUYER_PRIVATE_KEY);
const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
});

const res = await fetchWithPayment(
  "https://x402-tools.onrender.com/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006"
);
console.log(await res.json());
```

Local checkout:

```bash
node mcp/server.mjs
node examples/quickstart.mjs
```

The quickstart hits free `GET /preview`, lists all 19 paid routes from `GET /.well-known/x402`, and optionally pays `GET /price?symbol=ETH` when `BUYER_PRIVATE_KEY` is set.

## Payment setup

| Setting | Value |
| --- | --- |
| Protocol | x402 v2 `PAYMENT-SIGNATURE` and x402 v1 `X-PAYMENT` |
| Scheme | `exact` |
| Network | Base mainnet (`eip155:8453`) |
| Asset | Native USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Facilitator | Coinbase CDP Facilitator (primary when `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` are set). PayAI [https://facilitator.payai.network](https://facilitator.payai.network) is the fallback, and the only facilitator when those variables are unset. |
| Atomic units | `$0.002` = `2000`, `$0.005` = `5000`, `$0.01` = `10000`, `$0.02` = `20000`, `$0.03` = `30000`, `$0.05` = `50000` |

Unpaid paid-route calls return HTTP 402. The `payment-required` header contains x402 v2 payment requirements and is left unchanged. The JSON body includes `error` and a one-line `message` naming the USDC price on Base (`eip155:8453`) and stating that both `PAYMENT-SIGNATURE` (x402 v2) and `X-PAYMENT` (x402 v1) are accepted. On `GET /pre-trade` the message also mentions `?trial=true` (3 free calls/day/IP). After that trial quota is exhausted, `?trial=true` returns HTTP 402 with a distinct one-line reset and payment message. A retry of the same GET with `PAYMENT-SIGNATURE` or `X-PAYMENT` returns JSON. v2 payments settle through CDP first, with PayAI fallback on CDP network, 5xx, or unavailable errors. v1 payments are decoded and settled through CDP when CDP accepts v1, otherwise PayAI `exact` on `base`. Successful v1 settlement returns the standard `X-PAYMENT-RESPONSE` header. Paid routes advertise an `https://x402-tools.onrender.com/...` resource URL and `@x402/extensions/bazaar` discovery metadata.

CDP credentials are read only from the environment:

| Variable | Purpose |
| --- | --- |
| `CDP_API_KEY_ID` | Coinbase CDP API key ID for the CDP Facilitator |
| `CDP_API_KEY_SECRET` | Coinbase CDP API key secret for the CDP Facilitator |

Copy [`.env.example`](./.env.example) and fill in values locally or on Render. Never commit `.env`, never hardcode keys, and never log key values. When both variables are non-empty, Base mainnet `exact` payments settle through the CDP Facilitator first, with PayAI as fallback. When either variable is missing or empty, settlement uses PayAI only.

## Coinbase CDP Bazaar and Agentic.Market

Each paid route declares `extensions.bazaar` metadata: HTTP method, path, query schema, output schema and example, price, and a factual description of 500 characters or fewer. After the CDP Facilitator settles a payment for a route, Coinbase can index that route in the CDP Bazaar and Agentic.Market catalogs. PayAI Bazaar indexing continues to use the same discovery metadata.

All market and safety data comes from public blockchain JSON-RPC, Chainlink price feeds, and on-chain DEX factory/pool reads. No paid API keys are required. Every supported chain (`ethereum`, `base`, `bsc`, `arbitrum`, `polygon`, `solana`, `robinhood`, `ink`) has a primary free public RPC and at least one fallback RPC, with short TTL response caching. When every RPC for a chain fails or returns 429/5xx, `GET /pre-trade` returns HTTP 200 with `verdict_rating: "INSUFFICIENT_DATA"` and a populated `not_checked` list.

Upstream calls use a zero-dependency in-memory TTL cache capped at 750 entries with LRU eviction, in-flight request deduplication, and stale fallback on later upstream errors. Live price, gas, DEX, trending, and new-pair data stay cached for 60 seconds. Token safety, liquidity, audit, wallet, and launch data stay cached for 180 seconds. Token metadata, bytecode, decimals, and symbol stay cached for 15 minutes. Deployer history stays cached for 10 minutes. LP lock status stays cached for 5 minutes. Independent RPC reads run in parallel. Each public RPC call has a timeout, and fallback RPCs are hedged so one slow endpoint does not stall the response. Error responses, timeouts, and 4xx/5xx upstreams are never stored. Cached JSON responses include `X-Cache: HIT` or `X-Cache: MISS`. `GET /stats` reports cache hit/miss counters. `/preview` and paid endpoints are bounded to 12 seconds so a slow API cannot hang the caller. If a `/pre-trade` sub-check cannot finish in time, the response keeps the completed fields and lists the missing ones in `not_checked`. On startup, and again when `GET /health` is pinged, the server pre-warms `/pre-trade` for a curated list of well-known tokens in `config/prewarm-tokens.json`. Those warmups call the checker directly, so they are not counted as trial users or paid calls. Incomplete `INSUFFICIENT_DATA` payloads are not stored in the cache.

## Paid endpoints

| Route | Price | Query parameters |
| --- | --- | --- |
| `GET /report` | `$0.01` | none |
| `GET /safety` | `$0.02` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon`, `address=0x...` |
| `GET /price` | `$0.002` | `symbol=ETH` **or** `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|solana` and `address` |
| `GET /wallet` | `$0.02` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon`, `address=0x...` |
| `GET /gas` | `$0.002` | optional `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|all` (default `base`) |
| `GET /dex` | `$0.01` | `address=<tokenAddress>` **or** `q=<query>`, optional `chain=base\|solana\|ethereum\|bsc\|arbitrum\|polygon` |
| `GET /dex/trending` | `$0.01` | optional `chain=base\|solana\|ethereum\|all` (default `all`), `limit=10` (max `25`) |
| `GET /dex/liquidity` | `$0.02` | `token=<address>` **or** `address=<tokenAddress>`, optional `chain=base\|solana\|ethereum`, optional `tradeSizeUsd=1000` |
| `GET /dex/new-pairs` | `$0.02` | optional `chain=base\|solana\|ethereum\|all` (default `all`), `minLiquidityUsd=5000`, `limit=10` (max `25`) |
| `GET /bundle` | `$0.03` | `address=<tokenAddress>`, optional `chain=base` (default `base`) |
| `GET /audit` | `$0.03` | `token=<address>`, optional `chain=base\|solana` (auto-detects `0x` vs Solana mint) |
| `GET /launches` | `$0.02` | optional `chain=base\|solana\|robinhood\|ink\|all`, `minLiquidity=10000` |
| `GET /deep-audit` | `$0.05` | `token=<address>` (or `address=`), optional `chain=base\|solana\|ethereum\|bsc\|arbitrum\|polygon` |
| `GET /pre-trade` | `$0.01` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|solana\|robinhood\|ink`, `address=<token or mint>` |
| `GET /pre-trade/batch` | `$0.02` | `chain=...`, `addresses=` comma-separated list of 2 to 10 tokens. Quick screen only. Full checks stay on `/pre-trade`. |
| `GET /watch` | `$0.005` | `chain=base\|robinhood\|ink`, `addresses=` 1 to 20 tokens, optional `changes_since=` ISO time. Returns stored changes and `turned_hostile`. |
| `GET /approval-check` | `$0.005` | `chain=base\|robinhood\|ink`, `token=`, `spender=`, `amount=` integer or `unlimited`, optional `permit=` JSON. |
| `GET /insider-check` | `$0.04` | `chain=base\|robinhood\|ink`, `address=0x...`. Insider and ring screen. No free trial. |
| `GET /tx` | `$0.005` | `chain=base\|ethereum\|bsc\|arbitrum\|polygon\|solana\|robinhood\|ink`, `hash=<tx hash or Solana signature>` |

### `/report`

On-chain market snapshot from Chainlink `latestRoundData` feeds, plus a recent Base pool-creation count from `PairCreated` / `PoolCreated` logs.

### `/safety`

On-chain coin safety screen. Returns `PASS`, `CAUTION`, or `SKIP` from bytecode, proxy slots, owner, ERC-20 metadata, and DEX pool liquidity.

### `/price`

USD price lookup by ticker or by chain + token address. Uses Chainlink feeds for major assets and on-chain DEX pool reserves for other EVM tokens.

### `/wallet`

On-chain wallet snapshot. Returns native balance, nonce, contract bytecode flag, and `CLEAN` or `CAUTION`.

### `/gas`

EVM gas snapshot from public RPC plus Chainlink native-token USD prices. Returns gwei and estimated USD cost of a transfer and a swap.

### `/dex`

On-chain DEX pool snapshot. Returns the top pools sorted by liquidity, each with `liquidityUsd`, `priceUsd`, `dexId`, `pairAddress`, and token metadata from factory and pool reads.

### `/dex/trending`

DEX pairs ranked by recent on-chain swap activity over a bounded block window. Returns pair address, token symbol/address, chain, DEX, price USD, liquidity USD, and recent swap count.

### `/dex/liquidity`

Aggregated liquidity depth for one token across DEX pools. Accepts `token` or `address`. Returns total liquidity USD, top pools, liquidity concentration in the top pool, 1h and 24h buy/sell ratios, and a constant-product slippage/price-impact heuristic for `tradeSizeUsd`.

### `/dex/new-pairs`

Freshly created DEX pools from `PairCreated` / `PoolCreated` logs. Returns pair address, token addresses, block number, liquidity USD, and basic risk flags such as low liquidity.

### `/bundle`

One-call pre-trade pack. Runs on-chain price lookup, token safety, DEX pool liquidity, and an EVM gas estimate in parallel. A single read failure is reported on that section only; the rest of the JSON object still returns.

### `/audit`

One-shot Solana + Base token safety audit. Base uses bytecode, proxy, owner, ERC-20 metadata, and DEX pool liquidity. Solana uses SPL mint account fields and top holder concentration. Returns a plain-language risk summary and an overall risk level.

### `/launches`

Fresh DEX pools from on-chain creation logs on Base, Robinhood Chain, and Ink. Returns token metadata, liquidity, block number, and quick safety flags.

### `/deep-audit`

Composite paid audit for agents. Runs token safety, DEX liquidity/volume/pair health, live price/market metrics, and holder/launch signals in parallel. Returns a top-level `verdict`, `riskScore`, `riskFlags`, and `summary`, plus structured sub-sections. If one optional upstream times out, that section reports the error and the rest of the paid JSON still returns. If core safety and market data are both unavailable, the route returns 5xx and x402 does not settle.

### `/pre-trade`

One-call combo for trading bots. Required query: `chain` and `address`. Supported chains include `robinhood` (`4663`, aliases `robinhood-chain`) and `ink` (`57073`, alias `inkonchain`). Runs on-chain USD price, DEX pool/reserve liquidity, safety screen, chain gas or Solana priority fee, a read-only buy/sell simulation, read-only deployer history, and launchpad/hook inspection in parallel. On Robinhood Chain the launchpad field reports Pons V1/V2/V3 and Uniswap v3/v4 hook signals. On Ink it reports Sentry V5 and Hookit factory/hook signals. Returns the v1.3–v1.5 nested objects `price`, `liquidity`, `safety`, `gas`, `simulation`, `deployer`, `screenSummary`, and `verdict` (`rating`, `confidence`, `reasons`, `disclaimer`), plus frozen Schema v2 top-level fields and `launchpad`. `verdict.rating` is `LOW_RISK`, `ELEVATED_RISK`, `HIGH_RISK`, or `INSUFFICIENT_DATA`. `verdict.disclaimer` is "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety." Optional `trial=true` uses the 3/day/IP free quota.

Schema v2 (`schema_version`: `"2.0"`) top-level fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema_version` | `"2.0"` | Frozen Schema v2 identifier |
| `verdict` | object | Unchanged `{ rating, confidence, reasons, disclaimer }` |
| `verdict_rating` | string | Same value as `verdict.rating` |
| `reason_codes` | `string[]` | Deterministic codes from the closed set below |
| `buy_tax` | number or `null` | Simulated buy tax percent; `null` when simulation was not checked |
| `sell_tax` | number or `null` | Simulated sell tax percent; `null` when simulation was not checked |
| `can_sell` | boolean or `null` | Simulated sell result; `null` when simulation was not checked |
| `max_trade_size_usd` | `{ impact_2pct, impact_5pct }` | USD sizes for 2% and 5% constant-product impact from verified pool liquidity; both `null` when liquidity is unverified |
| `lp_locked_or_burned` | boolean or `null` | `true` when at least 90% of V2 LP `totalSupply` sits at `0x0` or `0xdead`, or when a launchpad LP lock is verified on-chain; otherwise `null` |
| `launchpad` | object | `{ detected, name, version, venue, uniswap_v4_hook, lp_locked_via_launchpad, status, note }` for Pons, Sentry, and Hookit inspection |
| `owner_powers` | object | `{ can_mint, can_pause, can_blacklist, owner_renounced }`; each value is boolean or `null` |
| `deployer` | object | Phase 2 deployer history object |
| `data_timestamp` | string | ISO-8601 UTC timestamp |
| `confidence` | `"high"` \| `"medium"` \| `"low"` | Same value as `verdict.confidence` |
| `not_checked` | `string[]` | Skipped, unsupported, or insufficient checks; `[]` when every listed check completed |

`reason_codes` closed set:

| Code | Condition |
| --- | --- |
| `CANNOT_BUY` | Simulated buy reverted or received 0 tokens |
| `HONEYPOT_SELL_FAILED` | Simulated sell reverted after a successful buy |
| `HIGH_BUY_TAX` | Simulated buy tax `>= 25` |
| `HIGH_SELL_TAX` | Simulated sell tax `>= 25` |
| `HIGH_COMBINED_TAX` | Simulated buy tax + sell tax `>= 30` |
| `ELEVATED_TAX` | Simulated buy or sell tax `>= 10` and `< 25` |
| `NO_LIQUIDITY` | EVM pool reads returned 0 pools |
| `LOW_LIQUIDITY` | Observed pool liquidity USD is below 10000 |
| `MINT_AUTHORITY_ACTIVE` | Solana mint authority is set |
| `FREEZE_AUTHORITY_ACTIVE` | Solana freeze authority is set |
| `OWNER_CAN_MINT` | EVM mint selector present and owner not renounced |
| `OWNER_CAN_PAUSE` | EVM pause selector present and owner not renounced |
| `OWNER_CAN_BLACKLIST` | EVM blacklist selector present and owner not renounced |
| `OWNER_NOT_RENOUNCED` | EVM `owner()` is set and not a dead address |
| `PROXY_CONTRACT` | EIP-1967 or EIP-1167 proxy pattern detected |
| `NO_CONTRACT_BYTECODE` | `eth_getCode` returned empty bytecode |
| `LP_NOT_LOCKED_OR_BURNED` | LP lock/burn status verified as false |
| `DEPLOYER_PRIOR_RUGS` | Verified `prior_rugs_found > 0` |
| `SIMULATION_NOT_CHECKED` | Buy/sell simulation status is `not_checked` |
| `DEPLOYER_INSUFFICIENT_DATA` | Deployer history or prior-token scan is `insufficient_data` |
| `RPC_PARTIAL_DATA` | Price, liquidity, or safety section failed |
| `PRICE_UNAVAILABLE` | On-chain USD price read failed or returned no price |
| `SAFETY_CHECK_FAILED` | Contract or mint inspection failed |
| `LIQUIDITY_CHECK_FAILED` | EVM DEX pool read failed |
| `impersonates_official_token` | Robinhood Chain token name or symbol matches an official tokenized stock at a different contract address |
| `suspicious_text` | Token name or symbol contains instruction-like text |
| `new_token_unproven` | Token is younger than 72 hours, so the rating cannot be better than `ELEVATED_RISK` |
| `changed_after_launch` | Stored history shows the token's risk went up after the first check |

`max_trade_size_usd` uses the deepest verified pool `liquidityUsd`. Quote-side reserve USD is `liquidityUsd / 2`. Trade size for impact `i` is `quoteReserveUsd * i / (1 - i)`, rounded to 2 decimals.

### `/tx`

On-chain transaction lookup. Required query: `chain` and `hash` (EVM transaction hash or Solana signature). Uses public JSON-RPC `eth_getTransactionByHash` plus `eth_getTransactionReceipt` on EVM, or `getTransaction` on Solana. Returns `confirmed`, `failed`, or `pending`, block or slot, from/to, native value, fee in native units and USD via Chainlink, and decoded ERC-20 `Transfer` logs when present.

## Free endpoints

| Route | Purpose |
| --- | --- |
| `GET /` | HTML storefront dashboard for browsers. JSON catalog when `Accept: application/json` or `?format=json` |
| `GET /preview` | Top 3 Chainlink USD asset prices from the on-chain report |
| `GET /health` | Local liveness JSON: `ok`, `uptimeSeconds`, `version`, `paidRoutes: 19`, facilitator names, and in-memory cache status. Does not call upstream APIs and does not include secrets |
| `GET /status` | Free HTML status page: uptime, version, rolling 24h `p50`/`p95` latency, and per-chain RPC health |
| `GET /status.json` | Free JSON status payload with the same fields as `/status` |
| `GET /check` | Self-test that all 19 paid routes return 402 and `/llms.txt` is served |
| `GET /llms.txt` | Machine-readable discovery file (`text/plain; charset=utf-8`) |
| `GET /openapi.json` | OpenAPI 3.1 spec covering every free and paid route, pricing, and `402` payment headers |
| `GET /.well-known/x402` | x402 discovery document listing all 19 paid endpoints, facilitator, network, `payTo`, and Bazaar discovery metadata |
| `GET /.well-known/x402.json` | Same discovery document as `/.well-known/x402` (`.json` alias for crawlers) |
| `GET /.well-known/agent.json` | Google A2A Agent Card for x402-tools 1.15.3, including 19 paid routes, `/mcp`, `/pre-trade?trial=true`, and `/.well-known/x402` |
| `GET /mcp` | Remote MCP endpoint info. `POST /mcp` is Streamable HTTP MCP JSON-RPC 2.0 |
| `GET /pre-trade?trial=true` | Free pre-trade trial, 3 calls per IP per UTC day. Default unpaid `GET /pre-trade` remains HTTP 402 |
| `GET /stats` | In-memory since-boot unpaid-vs-paid funnel counters, unique payer counts (`allTime`, `last7d`), repeat payers, paid calls per route, cache hit/miss stats, `uptimeSeconds`, rolling request plus paid-call latency `p50Ms` / `p95Ms`, and `funnel.last_7d` / `funnel.last_30d` split into `outside` and `self_test`. Trial users are counted from salted SHA-256 hashes. No payer addresses, PII, IP addresses, or secrets. Paying-wallet funnel counts survive restarts from the on-chain snapshot. Since-boot discovery, 402/200, and latency counters still reset when the instance restarts or spins down |
| `GET /metrics` | Free HTML `/pre-trade` accuracy page: example cases with explorer links, per-chain and per-launchpad `HIGH_RISK` flags, rugged/unsellable counts, `LOW_RISK` misses, dates covered, sample size, and methodology |
| `GET /metrics.json` | Free JSON accuracy metrics (`schema_version` `1.0`) with `by_chain`, `by_launchpad`, `dates_covered`, `example_cases`, and misses, merging committed `data/verdicts.jsonl` with newer runtime verdicts |
| `GET /metrics/verdicts.jsonl` | Free runtime verdict JSONL snapshot for the scheduled GitHub Action. Rows omit IP addresses, payer wallets, auth headers, and secrets |
| `GET /logo.png` | 512×512 service logo |
| `GET /favicon.ico` | Favicon |
| `GET /bazaar-status` | Coinbase CDP Bazaar listing count for this service's `payTo` address, from the public merchant discovery endpoint |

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
curl -i "https://x402-tools.onrender.com/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006"
curl -i "https://x402-tools.onrender.com/tx?chain=base&hash=0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d"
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
curl -s "https://x402-tools.onrender.com/.well-known/agent.json"
curl -s "https://x402-tools.onrender.com/mcp"
curl -s "https://x402-tools.onrender.com/pre-trade?trial=true&chain=base&address=0x4200000000000000000000000000000000000006"
curl -s "https://x402-tools.onrender.com/stats"
curl -s "https://x402-tools.onrender.com/metrics"
curl -s "https://x402-tools.onrender.com/metrics.json"
curl -s "https://x402-tools.onrender.com/metrics/verdicts.jsonl"
curl -s "https://x402-tools.onrender.com/bazaar-status"
```

## PayAI Bazaar indexing

PayAI lists a resource after a buyer payment carries the bazaar discovery metadata. From a local checkout, index all 19 paid routes with one command:

```bash
BUYER_PRIVATE_KEY=0x... node scripts/index-bazaar.mjs
```

Use a Base wallet that holds at least ~$0.30 USDC. The 15 routes cost $0.259 USDC total and settle to `payTo` `0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb`. Optional: `--base-url https://x402-tools.onrender.com`. Never commit `BUYER_PRIVATE_KEY`.

The live storefront runs on Render free tier. Free web services can spin down after about 15 minutes of inactivity, and the next request cold-starts the Node process. That cold start can add several seconds to the first paid or unpaid call after idle. In-memory `/stats` counters reset on restart, deploy, or spin-down. Uptime, `/stats` field meanings, Render free-tier cold starts, and upgrade revenue triggers are documented in [`docs/baseline-and-upgrade-triggers.md`](./docs/baseline-and-upgrade-triggers.md).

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

## AgentKit-compatible package

The publish-ready package [`x402-tools-agentkit`](./packages/x402-tools-agentkit) exposes `x402ToolsActionProvider()`. `pre_trade_verdict` calls `/pre-trade?trial=true` when no payment fetch is configured. The package never reads or logs private keys.

## License

MIT. See [LICENSE](./LICENSE).

Automated on-chain data screens only. Not financial or investment advice.
