# Data sources

This note records the outside sources `x402-tools` calls, as checked on 26 December 2026. It is a factual inventory, not legal advice.

## Flagged / review needed

1. **`https://api.robinhood.com/rhj/assets`**
   - Robinhood Chain developer docs publicly document this read-only endpoint: [Stock Token APIs](https://docs.robinhood.com/chain/stock-token-apis/). It is not an undocumented internal URL.
   - The same docs publish a 60 requests/second limit and say callers should respect cache windows.
   - Robinhood's brokerage [Customer Agreement](https://cdn.robinhood.com/assets/robinhood/legal/Robinhood-Customer-Agreement.pdf) section 29 says a third party may not use the API Package or develop Licensee Products without Robinhood's express written consent. That consent language is broader than the Chain developer docs. Review is still needed before treating the endpoint as unrestricted commercial use.
   - Handling in this repo: the live server does **not** call the endpoint on `/pre-trade`. It reads the committed snapshot `config/robinhood-stock-tokens.json`. `scripts/update-robinhood-assets.mjs` refreshes that snapshot at most once per 24 hours and keeps the previous file if the fetch fails.

2. **Base USDC `Transfer` logs via `eth_getLogs`**
   - `/stats`, `scripts/update-funnel.mjs`, and the answers-vs-payments check read Base USDC `Transfer` logs into `payTo` from free public Base RPCs.
   - Blockscout is not used by default. [Blockscout API docs](https://docs.blockscout.com/base-api) say Base API access requires a paid plan. Set `X402_FUNNEL_BLOCKSCOUT=1` only if RPC log reads fail and a last-resort explorer backup is required.
   - `/stats` returns the committed snapshot immediately and refreshes in the background. Log windows follow each RPC limit: `mainnet.base.org` up to 2000 blocks when available, PublicNode 500 blocks, `base.drpc.org` 100 blocks on the free plan. Background scans do not use `1rpc.io`.

3. **`https://polygon-rpc.com`**
   - Polygon announced deprecation of this public endpoint after 31 July 2026: [Polygon forum notice](https://forum.polygon.technology/t/deprecation-of-polygons-public-rpc-endpoints-mainnet-amoy/22014).
   - On 26 December 2026 the URL returned HTTP 401 `API key disabled`.
   - This release switches the default Polygon RPC to `https://polygon.drpc.org`, which [Polygon RPC docs](https://docs.polygon.technology/pos/reference/rpc-endpoints) list as a public endpoint.

4. **`https://eth.drpc.org`**
   - Default Ethereum RPC after `cloudflare-eth.com` was removed. [Cloudflare's migration guide](https://developers.cloudflare.com/web3/reference/migration-guide/) says the legacy hostname is being deprecated.
   - Second healthy Ethereum fallback is `https://rpc.flashbots.net`.

5. **`https://1rpc.io/...`**
   - Last-resort fallback only. [1RPC pricing](https://www.1rpc.io/) lists the public plan at 200 requests/day. That quota is too small for a busy fallback.

6. **Public chain RPCs in general**
   - Base, Solana, Robinhood Chain, Arbitrum, and Ink public endpoints are documented as free and rate-limited, and several of those docs say they are not for production traffic. The service uses them because the budget is $0, with fallbacks and short caches.

## Sources not called

Runtime source files do not call DexScreener, GeckoTerminal, GoPlus, RugCheck, DefiLlama, or CoinGecko. `test/legal-sources.test.mjs` checks that those domains stay out of runtime files.

Chainlink prices are read from on-chain aggregator contracts through the public RPCs below. There is no separate Chainlink HTTP API call.

## Complete table

| Source | Used for | Caching / rate behavior | Permitted / status | Terms link |
| --- | --- | --- | --- | --- |
| `https://api.robinhood.com/rhj/assets` | Official Robinhood stock-token list for `impersonates_official_token` | Live server uses the committed snapshot. Refresh script skips if the snapshot is newer than 24 hours. Docs publish 60 req/s. | Documented by Robinhood Chain docs. Customer Agreement s.29 consent language still needs review. | [Stock Token APIs](https://docs.robinhood.com/chain/stock-token-apis/), [Customer Agreement](https://cdn.robinhood.com/assets/robinhood/legal/Robinhood-Customer-Agreement.pdf) |
| `https://docs.robinhood.com/chain/contracts/` | Human docs pointer for WETH, USDG, and stock tokens | Not fetched at runtime | Public documentation | [Token contracts](https://docs.robinhood.com/chain/contracts/) |
| `https://rpc.mainnet.chain.robinhood.com` | Robinhood Chain JSON-RPC | Short RPC cache, hedged fallback | Public endpoint, documented as rate-limited and not recommended for production | [Connecting to Robinhood Chain](https://docs.robinhood.com/chain/connecting/) |
| `https://robinhood.drpc.org` | Robinhood Chain RPC fallback | Same RPC cache | dRPC free public node, rate-limited | [dRPC rate limiting](https://drpc.org/docs/howitworks/ratelimiting), [dRPC terms](https://drpc.org/terms-of-use) |
| `https://mainnet.base.org` | Base JSON-RPC | Short RPC cache, hedged fallback | Public, free, rate-limited, docs say not suitable for production | [Connect to Base](https://docs.base.org/get-started/connect-to-base), [Base Terms](https://docs.base.org/terms-of-service) |
| `https://base.drpc.org` | Base RPC fallback | Same RPC cache | dRPC free public node | [dRPC rate limiting](https://drpc.org/docs/howitworks/ratelimiting) |
| `https://base-rpc.publicnode.com` | Base RPC fallback | Same RPC cache | Free public endpoint. Terms allow automated development and production use, including AI agents. Rate-limited. | [PublicNode terms](https://www.publicnode.com/terms), [Base PublicNode](https://base.publicnode.com/) |
| `https://base.publicnode.com` | Base RPC fallback | Same RPC cache | Same PublicNode service as `base-rpc.publicnode.com`. Checked live on 1 January 2027 without a key. | [PublicNode terms](https://www.publicnode.com/terms) |
| `https://1rpc.io/base` | Base RPC last resort for live requests only | Same RPC cache | Public plan listed at 200 requests/day. Pre-warm and background funnel scans do not use this endpoint. | [1RPC](https://www.1rpc.io/), [1RPC terms](https://www.1rpc.io/tou) |
| Base USDC contract `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` via public Base RPC `eth_getLogs` | `/stats` paying-wallet transfers and funnel snapshot | 5 minute cache; resume from snapshot `lastBlock`; page by RPC range limit | On-chain public reads | [Base contract addresses](https://docs.base.org/base-chain/network-information/base-contracts) |
| `https://base.blockscout.com/api/v2/addresses/.../token-transfers` | Optional last-resort backup only when `X402_FUNNEL_BLOCKSCOUT=1` | Off by default | Review needed: Base API paid-plan docs | [Blockscout Base API](https://docs.blockscout.com/base-api) |
| `https://eth.drpc.org` | Ethereum JSON-RPC and Chainlink reads | Short RPC cache, hedged fallback | dRPC free public node | [dRPC rate limiting](https://drpc.org/docs/howitworks/ratelimiting) |
| `https://rpc.flashbots.net` | Ethereum RPC fallback | Same RPC cache | Public Flashbots Protect RPC | [Flashbots docs](https://docs.flashbots.net/) |
| `https://1rpc.io/eth` | Ethereum last-resort RPC | Same RPC cache | Public plan listed at 200 requests/day | [1RPC](https://www.1rpc.io/) |
| `https://eth.drpc.org` | Ethereum RPC fallback | Same RPC cache | dRPC free public node | [dRPC rate limiting](https://drpc.org/docs/howitworks/ratelimiting) |
| `https://bsc-dataseed.bnbchain.org` | BNB Chain JSON-RPC | Short RPC cache, hedged fallback | Official public endpoint, 10K requests / 5 min; `eth_getLogs` disabled on listed mainnet endpoints | [BNB Chain JSON-RPC](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/) |
| `https://bsc.drpc.org` | BNB Chain RPC fallback | Same RPC cache | dRPC free public node | [dRPC rate limiting](https://drpc.org/docs/howitworks/ratelimiting) |
| `https://1rpc.io/bnb` | BNB Chain RPC fallback | Same RPC cache | Public plan listed at 200 requests/day | [1RPC](https://www.1rpc.io/) |
| `https://arb1.arbitrum.io/rpc` | Arbitrum JSON-RPC | Short RPC cache, hedged fallback | Official public endpoint, no uptime or rate-limit guarantee | [Arbitrum RPC endpoints](https://docs.arbitrum.io/arbitrum-essentials/reference/node-providers) |
| `https://arbitrum.drpc.org` | Arbitrum RPC fallback | Same RPC cache | dRPC free public node | [dRPC rate limiting](https://drpc.org/docs/howitworks/ratelimiting) |
| `https://1rpc.io/arb` | Arbitrum RPC fallback | Same RPC cache | Public plan listed at 200 requests/day | [1RPC](https://www.1rpc.io/) |
| `https://polygon.drpc.org` | Polygon JSON-RPC default | Short RPC cache, hedged fallback | Listed by Polygon as a public RPC; dRPC free-tier limits apply | [Polygon RPC endpoints](https://docs.polygon.technology/pos/reference/rpc-endpoints) |
| `https://1rpc.io/matic` | Polygon RPC fallback | Same RPC cache | Public plan listed at 200 requests/day | [1RPC](https://www.1rpc.io/) |
| `https://rpc-gel.inkonchain.com` | Ink JSON-RPC | Short RPC cache, hedged fallback | Official public endpoint | [Ink network information](https://docs.inkonchain.com/general/network-information) |
| `https://rpc-ten.inkonchain.com` | Ink RPC fallback | Same RPC cache | Official public Tenderly endpoint listed by Ink docs | [Ink RPC](https://docs.inkonchain.com/tools/rpc) |
| `https://ink.drpc.org` | Ink RPC fallback | Same RPC cache | Listed by Ink docs; dRPC free-tier limits apply | [Ink RPC](https://docs.inkonchain.com/tools/rpc) |
| `https://api.mainnet-beta.solana.com` | Solana JSON-RPC | Short RPC cache, hedged fallback | Official public endpoint, rate-limited, docs say not for production | [Solana clusters](https://solana.com/developers/docs/references/clusters) |
| `https://solana-mainnet.gateway.tatum.io` | Solana RPC fallback | Same RPC cache | Public gateway that answered getSlot without a key during this check | [Solana clusters](https://solana.com/developers/docs/references/clusters) |
| Chainlink aggregator contracts | USD prices via `eth_call` on public RPC | Price cache 60s | On-chain public reads, not a separate HTTP API | [Chainlink data feeds](https://docs.chain.link/data-feeds) |
| `https://api.cdp.coinbase.com/platform/v2/x402` | CDP facilitator verify/settle when CDP credentials are set | Called only on paid settlement | Documented CDP API; requires CDP credentials | [CDP facilitator](https://docs.cdp.coinbase.com/x402/seller/facilitator), [CDP terms](https://www.coinbase.com/legal/developer-platform/terms-of-service) |
| `https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant` | `/bazaar-status` CDP listing lookup | Short cache | Public discovery endpoint used by `/bazaar-status` | [CDP terms](https://www.coinbase.com/legal/developer-platform/terms-of-service) |
| `https://facilitator.payai.network` | PayAI facilitator verify/settle, and fallback when CDP fails | Called only on paid settlement | Public facilitator; terms grant a limited use license | [PayAI facilitator](https://facilitator.payai.network/about), [PayAI terms](https://payai.network/terms-of-service) |
| `https://facilitator.payai.network/discovery/resources` | `/bazaar-status` PayAI listing lookup | Short cache | Public discovery endpoint | [PayAI terms](https://payai.network/terms-of-service) |

## Operator notes

- `$0` budget means these free public endpoints stay in use, with caches and fallbacks.
- Env overrides such as `BASE_RPC_URL` can point a chain at another public RPC. This inventory covers the defaults in `onchain.mjs`.
- Explorer links on `/metrics` are HTML links for humans. The server does not scrape Basescan, Etherscan, or the other explorer HTML pages.
