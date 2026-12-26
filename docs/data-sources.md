# Data sources

This note records the outside sources `x402-tools` calls, as checked on 26 December 2026. It is a factual inventory, not legal advice.

## Flagged / review needed

1. **`https://api.robinhood.com/rhj/assets`**
   - Robinhood Chain developer docs publicly document this read-only endpoint: [Stock Token APIs](https://docs.robinhood.com/chain/stock-token-apis/). It is not an undocumented internal URL.
   - The same docs publish a 60 requests/second limit and say callers should respect cache windows.
   - Robinhood's brokerage [Customer Agreement](https://cdn.robinhood.com/assets/robinhood/legal/Robinhood-Customer-Agreement.pdf) section 29 says a third party may not use the API Package or develop Licensee Products without Robinhood's express written consent. That consent language is broader than the Chain developer docs. Review is still needed before treating the endpoint as unrestricted commercial use.
   - Handling in this repo: the live server does **not** call the endpoint on `/pre-trade`. It reads the committed snapshot `config/robinhood-stock-tokens.json`. `scripts/update-robinhood-assets.mjs` refreshes that snapshot at most once per 24 hours and keeps the previous file if the fetch fails.

2. **`https://base.blockscout.com/api/v2/...`**
   - `/stats` uses this public explorer API to read Base USDC transfers into `payTo`, with public Base JSON-RPC as fallback.
   - [Blockscout API docs](https://docs.blockscout.com/base-api) say Base API access on `api.blockscout.com` requires a paid plan. The instance host `base.blockscout.com` answered without a key during this check, but the paid-plan language makes the permission unclear.
   - [Blockscout API Terms](https://dev.blockscout.com/terms-and-conditions) also require attribution when API content is displayed, and restrict republishing API content as a standalone dataset. `/stats` returns counts only. `data/funnel.json` stores transfer rows in the git repo and is excluded from the npm package.
   - Live refresh is cached for 5 minutes.

3. **`https://polygon-rpc.com`**
   - Polygon announced deprecation of this public endpoint after 31 July 2026: [Polygon forum notice](https://forum.polygon.technology/t/deprecation-of-polygons-public-rpc-endpoints-mainnet-amoy/22014).
   - On 26 December 2026 the URL returned HTTP 401 `API key disabled`.
   - This release switches the default Polygon RPC to `https://polygon.drpc.org`, which [Polygon RPC docs](https://docs.polygon.technology/pos/reference/rpc-endpoints) list as a public endpoint.

4. **`https://cloudflare-eth.com`**
   - Still the default Ethereum RPC, with `1rpc.io` and `eth.drpc.org` fallbacks.
   - [Cloudflare's migration guide](https://developers.cloudflare.com/web3/reference/migration-guide/) says legacy `cloudflare-eth.com` hostnames are being deprecated. A 26 December 2026 `eth_blockNumber` call still returned a block number. Treat this endpoint as unstable.

5. **`https://1rpc.io/...`**
   - Used as a fallback RPC. [1RPC pricing](https://www.1rpc.io/) lists the public plan at 200 requests/day. That quota is too small for a busy fallback. A 26 December 2026 call from this environment also returned a plan usage-limit error on `1rpc.io/base` during an earlier scan.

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
| `https://1rpc.io/base` | Base RPC fallback | Same RPC cache | Public plan listed at 200 requests/day | [1RPC](https://www.1rpc.io/), [1RPC terms](https://www.1rpc.io/tou) |
| `https://base.blockscout.com/api/v2/addresses/.../token-transfers` | `/stats` paying-wallet transfers | 5 minute cache; JSON-RPC fallback | Review needed: Base API paid-plan docs vs public explorer host | [Blockscout Base API](https://docs.blockscout.com/base-api), [API terms](https://dev.blockscout.com/terms-and-conditions) |
| `https://cloudflare-eth.com` | Ethereum JSON-RPC and Chainlink reads | Short RPC cache, hedged fallback | Review needed: legacy hostname deprecation | [Cloudflare migration guide](https://developers.cloudflare.com/web3/reference/migration-guide/) |
| `https://1rpc.io/eth` | Ethereum RPC fallback | Same RPC cache | Public plan listed at 200 requests/day | [1RPC](https://www.1rpc.io/) |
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
| `https://rpc-qnd.inkonchain.com` | Ink RPC fallback | Same RPC cache | Official public endpoint | [Ink RPC](https://docs.inkonchain.com/tools/rpc) |
| `https://ink.drpc.org` | Ink RPC fallback | Same RPC cache | Listed by Ink docs; dRPC free-tier limits apply | [Ink RPC](https://docs.inkonchain.com/tools/rpc) |
| `https://api.mainnet-beta.solana.com` | Solana JSON-RPC | Short RPC cache, hedged fallback | Official public endpoint, rate-limited, docs say not for production | [Solana clusters](https://solana.com/developers/docs/references/clusters) |
| `https://solana.drpc.org` | Solana RPC fallback | Same RPC cache | dRPC free public node; a November 2026 third-party probe reported HTTP 400 on this host | [dRPC rate limiting](https://drpc.org/docs/howitworks/ratelimiting) |
| Chainlink aggregator contracts | USD prices via `eth_call` on public RPC | Price cache 60s | On-chain public reads, not a separate HTTP API | [Chainlink data feeds](https://docs.chain.link/data-feeds) |
| `https://api.cdp.coinbase.com/platform/v2/x402` | CDP facilitator verify/settle when CDP credentials are set | Called only on paid settlement | Documented CDP API; requires CDP credentials | [CDP facilitator](https://docs.cdp.coinbase.com/x402/seller/facilitator), [CDP terms](https://www.coinbase.com/legal/developer-platform/terms-of-service) |
| `https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant` | `/bazaar-status` CDP listing lookup | Short cache | Public discovery endpoint used by `/bazaar-status` | [CDP terms](https://www.coinbase.com/legal/developer-platform/terms-of-service) |
| `https://facilitator.payai.network` | PayAI facilitator verify/settle, and fallback when CDP fails | Called only on paid settlement | Public facilitator; terms grant a limited use license | [PayAI facilitator](https://facilitator.payai.network/about), [PayAI terms](https://payai.network/terms-of-service) |
| `https://facilitator.payai.network/discovery/resources` | `/bazaar-status` PayAI listing lookup | Short cache | Public discovery endpoint | [PayAI terms](https://payai.network/terms-of-service) |

## Operator notes

- `$0` budget means these free public endpoints stay in use, with caches and fallbacks.
- Env overrides such as `BASE_RPC_URL` can point a chain at another public RPC. This inventory covers the defaults in `onchain.mjs`.
- Explorer links on `/metrics` are HTML links for humans. The server does not scrape Basescan, Etherscan, or the other explorer HTML pages.
