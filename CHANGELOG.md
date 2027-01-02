# Changelog

## [1.15.3] - 2027-01-02

- Run Launch Watch and established-token sampling inside the Render service, which already has the keyed RPC endpoints. The GitHub Action no longer samples. Daily caps stay 50 Robinhood Chain, 15 Base, and 10 Ink, with the same 70% compute-unit backoff.
- Re-run the clean backtest with archive reads at launch, 24 hours, and 7 days. Keep the numbers labeled backtest and out of live pass-bar math.
- Show the last Launch Watch run, sample count, and compute-unit use on /status.
- Keep Launch Watch state in its own file so it does not overwrite change-watch history.

## [1.15.2] - 2027-01-02

- Re-run the public insider cases with ring memory off, using only launch-time snipe-tax, bundle, and cluster signals. Show the backtest on /metrics, labeled backtest and kept out of live pass-bar math.
- Raise Launch Watch to 50 Robinhood Chain launches a day, plus 15 on Base and 10 on Ink. Halve those caps when estimated monthly compute units reach 70% of the free 30 million limit. Show usage on /status.
- Read Pons launch time for established-token age when historical contract state is pruned. The 3 to 30 day age window and the $1,000 liquidity rule stay unchanged.

## [1.15.1] - 2027-01-02

- Enable paid GET /insider-check at $0.04. The route has no free trial, settles before the response, and uses its own per-chain daily RPC budget.
- List /insider-check in discovery, OpenAPI, llms.txt, the MCP catalog, and the agent card. Other paid route prices stay unchanged. llms.txt also lists /watch and /approval-check.

## [1.15.0] - 2027-01-02

- Check Pons V2 snipe-tax exemptions from the verified curve events, and block LOW_RISK when exempt wallets bought at least 20% of supply. At 50% the rating is HIGH_RISK. Reason code `exempt_wallets_bought_supply`.
- Flag same-transaction and same-block early buys, linked clusters, and ring-memory links on Base, Robinhood Chain, and Ink. Reason codes `bundled_supply`, `linked_cluster_concentration`, and `linked_to_prior_rug_wallets`.
- Show a historical insider backtest on /metrics, separate from live forward-tracked calibration. Pass bars still use live data only.
- Keep GET /insider-check disabled. Paid route count stays 18. /pre-trade stays $0.01.
- Show insider data-call usage on /status.

## [1.14.0] - 2027-01-02

- Tokens younger than 72 hours still cannot rate better than ELEVATED_RISK. A regression test fails if that cap is skipped.
- If the deployer still holds at least half of the pool LP tokens, and the LP is not locked or burned, LOW_RISK is blocked with reason code `creator_controls_liquidity`.
- Add an established-token sample for tokens 3 to 30 days old, tagged self_sampled, with 7-day and 30-day outcomes kept separate from new launches.
- Show catch rate, false alarm rate, and both outreach bars on /metrics and /metrics.json.
- Read Base, Robinhood Chain, and Ink RPC from `BASE_RPC_URL`, `ROBINHOOD_RPC_URL`, and `INK_RPC_URL`, keep public fallbacks, and redact keyed RPC URLs on /status.
- Paid route count stays 18. No price changes.

## [1.13.0] - 2027-01-01

- Enable paid GET /watch at $0.005 for up to 20 tokens on one chain.
- Enable paid GET /approval-check at $0.005.
- List both routes in OpenAPI, llms.txt, the README, MCP tools, and Bazaar metadata.
- Add copy-paste examples for /watch and /approval-check.
- Bump the service version to 1.13.0. Paid route count is 18.

## [1.12.1] - 2027-01-01

- Add a background change-watch engine for recent Base, Robinhood Chain, and Ink tokens. Failed reads are stored as not_checked.
- Add /pre-trade fields rechecked_at and last_change when history exists, plus reason code changed_after_launch.
- Show tokens that turned hostile after launch on /metrics, and change-watch health on /status.
- Build /watch and /approval-check, but keep both disabled and unlisted until prices are approved. Both return HTTP 503 coming soon.
- Keep paid route count at 16. Version 1.12.1.

## [1.12.0] - 2027-01-01

- Lock outcome rules as RUG, DIED, ALIVE, and UNKNOWN. Missing data is never RUG. Only RUG counts as a miss.
- Tokens younger than 72 hours cannot rate better than ELEVATED_RISK. Every /pre-trade answer includes confidence high, medium, or low.
- Publish calibration on /metrics and /metrics.json. Launch Watch targets 100 self-sampled tokens per chain and never counts them as sales.
- Add a weekly miss review that proposes checks only.
- Replace the full batch check with a $0.02 quick screen for 2 to 10 tokens. Full checks stay on GET /pre-trade.
- Keep the original 15 paid route prices unchanged. Version stays 1.12.0.

## [1.11.2] - 2027-01-01

- Trial quota uses Render `True-Client-IP` when that header is present. Otherwise it uses the left-most `X-Forwarded-For` address. The proxy hop is not used as the client identity.
- Keep 15 paid routes and frozen prices. Bump the service version to 1.11.2.

## [1.11.1] - 2027-01-01

- Missing or partial pool reads no longer produce `HIGH_RISK` by themselves. `NO_LIQUIDITY` and thin-liquidity flags apply only after pool discovery finishes. A partial read returns `INSUFFICIENT_DATA` or the rating from the data that did come back, with `RPC_PARTIAL_DATA`.
- Base pool discovery still checks every Uniswap v3 fee tier. Incomplete pool lists are not cached.
- Startup pre-warm waits, then checks one token at a time, with a longer pause on Base. Pre-warm and background funnel scans do not use `1rpc.io`. Public RPCs back off after rate-limit errors.
- Two free PublicNode Base RPCs were added ahead of `1rpc.io`.
- `/stats` returns the saved snapshot immediately and refreshes in the background. It does not wait on a live chain scan.
- Trial responses are not stored by caches. The trial quota uses the connecting client IP, and `all_time` counts trial users.
- Keep 15 paid routes and frozen prices. Bump the service version to 1.11.1.

## [1.11.0] - 2027-01-01

- Part 1: known official tokens show issuer controls as information and do not raise the rating on those controls alone. Pool discovery checks every Uniswap v3 fee tier and ranks pools by observed liquidity. A thin router simulation is skipped when a deeper Uniswap v4 pool exists.
- Part 2: paid answers are sent only after settlement succeeds. A failed settle, a settle timeout, or a reused payment returns no paid data. Free trial stays at 3 calls per IP per UTC day, with a daily trial budget and a concurrency cap. `/status` reports payment reconciliation and the public RPC list for each chain.
- Part 3: `/stats` counts Base USDC payments from public `eth_getLogs` reads. Repeat buyers are listed with shortened wallet addresses. If the log scan has not reached the latest block, coverage is marked incomplete.
- Part 4: `/pre-trade` can attach an Ed25519 receipt when `RECEIPT_SIGNING_KEY` is set. The public key is at `/.well-known/x402-tools-signing-key`. `GET /verify` and `POST /verify` check a receipt.
- Part 5: free `GET /terms` and `GET /terms.json` say the checks are information only, accuracy is not guaranteed, and buyers are responsible for their own trades.
- Part 6: the ERC-8004 registration file is served at `/.well-known/agent-registration.json`. Virtuals ACP and OKX.AI listing steps are drafts only.
- Part 7: research notes cover a future agent trust check, a future drone flight check, and whether X Layer is worth adding later. No new routes were added for those notes.
- Keep 15 paid routes and frozen prices. Ratings stay `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA`. Bump the service version to 1.11.0.

## [1.10.1] - 2026-12-26

- Fix 1: `/pre-trade` keeps a longer bounded budget, looks up DEX pools in parallel, and no longer lets the safety check wait on the pool scan. Well-known tokens are pre-warmed in the background on startup and from `GET /health`. Incomplete `INSUFFICIENT_DATA` payloads are not cached. Pre-warm calls are not counted as trial users or paid calls.
- Fix 2: `/stats` paying-wallet counts come from Base USDC `Transfer` events into `payTo`. A daily snapshot in `data/funnel.json` is merged with newer on-chain transfers after a restart. Self-test wallets stay in `self_test`. Verification wallets stay in `verification`. Hashed trial users can be restored from the snapshot. `/stats` still returns counts only. `data/funnel.json` and `data/*.jsonl` stay out of the npm package.
- Fix 3: document every outside data source in `docs/data-sources.md`. Robinhood `GET /rhj/assets` is a documented Chain API, but Customer Agreement section 29 still needs review. The live server reads the committed stock-token snapshot and refreshes it at most once per 24 hours. Default Polygon RPC moves from the retired `polygon-rpc.com` endpoint to `polygon.drpc.org`.
- Keep 15 paid routes and frozen prices. Ratings stay `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA`. Bump the service version to 1.10.1.


## [1.10.0] - 2026-12-26

- Part 1: shorten hot-path timeouts, add bounded metadata/deployer/LP/RPC-health cache tiers, hedge fallback RPCs, and return partial `/pre-trade` JSON with `not_checked` instead of hanging. Add free `GET /status` and `GET /status.json`.
- Part 2: add daily Launch Watch self-sampling for Base, Robinhood Chain, and Ink. Self-sampled rows use `source: "self_sampled"` and are not counted as sales. `/metrics` and `/metrics.json` report `by_chain`, `by_launchpad`, date ranges, miss counts, and logged example cases with explorer links.
- Part 3: add copy-paste `examples/` for AgentKit, `@x402/fetch`, the official Python `x402` client, MCP configs, and a Vercel AI SDK tool. Each example calls `/pre-trade` and skips a buy when `verdict_rating` is `HIGH_RISK` or `can_sell` is `false`. README opens with a 60-second quick start.
- Part 5: free `/preview` and `/pre-trade?trial=true` include `paid_check_includes`. Trial quota stays off the paying path. `/stats` adds a `funnel` with `last_7d` and `last_30d` counts split into `outside` and `self_test`. Trial users are counted from salted SHA-256 hashes.
- Part 6: add verified Uniswap v2 factories on Robinhood Chain and Ink, extend `/launches` to those chains, and inspect older official Pons v2 factories plus Sentry V4. Add `impersonates_official_token` from the official Robinhood stock-token registry and `suspicious_text` for instruction-like token metadata. Serve `GET /.well-known/ai-tool/pre-trade.json`. Document Robinhood agentic trading readiness in `docs/robinhood-agentic-watch.md`.
- Keep 15 paid routes and frozen prices. Ratings stay `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA`. Bump the service version to 1.10.0.

## [1.9.0] - 2026-12-26

- Accept both x402 v2 `PAYMENT-SIGNATURE` and x402 v1 `X-PAYMENT` on paid routes. v2 settlement stays on the CDP Facilitator when CDP credentials are set, with automatic PayAI fallback on CDP network, 5xx, or unavailable errors. v1 payloads are validated for `x402Version === 1`, scheme `exact`, and network `base` or `eip155:8453`, then verified and settled through CDP when CDP accepts v1, otherwise PayAI `exact` on `base`. Successful v1 settlement returns `X-PAYMENT-RESPONSE`.
- Keep the standard `payment-required` header on HTTP 402 responses and add a one-line JSON `message` naming the USDC price on Base (`eip155:8453`) and both accepted payment headers. `GET /pre-trade` also mentions `?trial=true` (3 free calls/day/IP). Exhausted trial quota returns a distinct one-line reset and payment message.
- Give every supported chain (`ethereum`, `base`, `bsc`, `arbitrum`, `polygon`, `solana`, `robinhood`, `ink`) a primary free public JSON-RPC plus at least one fallback, with short TTL response caching. When every RPC for a chain fails or returns 429/5xx, `GET /pre-trade` returns HTTP 200 with `verdict_rating: "INSUFFICIENT_DATA"` and populated `not_checked`.
- Document v1/v2 header support, fallback RPCs, and Render free-tier latency/cold-start characteristics in `README.md`, `/openapi.json`, and `/llms.txt`. Ratings stay `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA`. Paid route count stays 15. Bump the service version to 1.9.0.

## [1.8.0] - 2026-12-26

- Add Robinhood Chain (`4663`, canonical name `robinhood`, aliases `robinhood-chain` and `4663`) and Ink (`57073`, canonical name `ink`, aliases `inkonchain` and `57073`) to `/pre-trade`, `/tx`, and `/metrics`. Both chains use ETH gas, official public JSON-RPC with fallback, and env overrides `ROBINHOOD_RPC_URL` / `INK_RPC_URL`.
- Read Robinhood pools from the official Uniswap v3 factory and Uniswap v4 StateView. Read Ink pools from the official Uniswap v3 factory and Uniswap v4 StateView. Native USD still comes from Chainlink ETH/USD feeds.
- Add `launchpads.mjs` and a `/pre-trade` `launchpad` object. Ink inspection checks Sentry V5 factory, StateView, LP vault, and launch hook from the official Sentry Ink integration page, plus Hookit Factory v3 / MasterLaunchHook / GraduatedFeeHook signals from official Hookit docs. Robinhood inspection checks Pons V1/V2/V3 factory, hook, and deployer signals from official Pons docs.
- When Sentry LP vault `lockedLiquidity(token)` is greater than zero, set Schema v2 `lp_locked_or_burned` to `true`. Unverified launchpad lock stays `null`.
- `/metrics`, `/metrics.json`, and `scripts/update-metrics.mjs` record and resolve 24h/7d outcomes for `robinhood` and `ink` in `by_chain`. Ratings stay `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA`. Paid route count stays 15. Bump the service version to 1.8.0.

## [1.7.0] - 2026-12-26

- Add append-only `/pre-trade` verdict logging in `metrics.mjs`. Paid and `trial=true` responses append a JSONL row with chain, normalized token address, rating, `reason_codes`, ISO-8601 UTC timestamp, and on-chain baselines (`baseline_price_usd`, `baseline_liquidity_usd`, `baseline_can_sell`). Logs omit IP addresses, payer wallets, auth headers, and secrets.
- Expose free read-only `GET /metrics`, `GET /metrics.json`, and `GET /metrics/verdicts.jsonl`. Live metrics merge committed `data/verdicts.jsonl` with newer runtime rows. Ratings stay `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA`.
- Add `scripts/update-metrics.mjs` and `.github/workflows/metrics-snapshot.yml`. Every 6 hours the Action snapshots runtime verdicts, resolves 24h and 7d on-chain outcomes from public JSON-RPC, Chainlink feeds, and DEX pool contracts, and commits `data/verdicts.jsonl` plus `data/metrics.json` when they change.
- Link `/metrics` from the storefront, `README.md`, `/llms.txt`, `/openapi.json`, and `GET /pre-trade` via `metrics_url`. Schema v2 fields stay intact. Paid route count stays 15. Bump the service version to 1.7.0.

## [1.6.0] - 2026-12-26

- Freeze `GET /pre-trade` Schema v2 (`schema_version: "2.0"`) while keeping every v1.3–v1.5 nested field and the existing `verdict` object (`rating`, `confidence`, `reasons`, `disclaimer`).
- Add top-level `verdict_rating`, `reason_codes`, `buy_tax`, `sell_tax`, `can_sell`, `max_trade_size_usd`, `lp_locked_or_burned`, `owner_powers`, `deployer`, `data_timestamp`, `confidence`, and `not_checked`.
- `reason_codes` is a deterministic `string[]` from a documented closed set of uppercase snake_case codes aligned with simulation, liquidity, safety, owner, LP, deployer, and RPC checks. Ratings stay `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA`.
- `buy_tax`, `sell_tax`, and `can_sell` are numbers or booleans when simulation is `checked`, otherwise `null`. `max_trade_size_usd` reports 2% and 5% constant-product impact sizes from verified pool `liquidityUsd`, rounded to 2 decimals, or `null` when liquidity is unverified.
- `lp_locked_or_burned` is `true` only when public RPC verifies that at least 90% of a V2 pair LP `totalSupply` is held by `0x0` or `0xdead`. Unverified lock or burn status is `null` and listed in `not_checked`.
- Document Schema v2 fields and the `reason_codes` table in `openapi.json`, `llms.txt`, `mcp/catalog.mjs`, and `README.md`. Paid route count stays 15. Bump the service version to 1.6.0.

## [1.5.0] - 2026-12-25

- Add read-only deployer history inside `GET /pre-trade` via `deployer.mjs`. The lookup binary-searches public JSON-RPC `eth_getCode` to find the creation block, then reads the creation transaction for `deployer`, `creation_block`, and `creation_tx`.
- Attach a backward-compatible `deployer` object to `/pre-trade` with `status`, `address`, `creation_block`, `creation_tx`, `deployer_tx_count`, `prior_tokens_found`, `prior_rugs_found`, `prior_rug_signals`, and `note`. Existing v1.4.0 fields, including `verdict` and `simulation`, are unchanged.
- When free public RPCs prune historical state, throttle, time out, or the chain is Solana, return `deployer.status: "insufficient_data"` with a factual note. Do not guess a creator and do not inflate `verdict` from missing deployer history.
- Bound prior-token discovery to free-RPC log windows. If prior deployments cannot be enumerated, return `prior_tokens_found: "insufficient_data"`. Fold only verified prior rug evidence (`prior_rugs_found > 0`) into `HIGH_RISK`.
- Keep `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA` ratings and the existing non-advice disclaimer. Paid route count stays 15. Bump the service version to 1.5.0.

## [1.4.0] - 2026-12-25

- Freeze paid routes at 15 and document that `GET /pre-trade` is the flagship endpoint, with `GET /tx` as the companion lookup. New work goes into proving and hardening `/pre-trade`.
- Add read-only EVM buy/sell simulation inside `GET /pre-trade` via `trade-sim.mjs`. The simulator uses public JSON-RPC `eth_simulateV1` first, then `eth_call` with state overrides, and returns `not_checked` when the public RPC cannot run the check. Solana stays `not_checked`.
- Attach a backward-compatible `simulation` object to `/pre-trade` with `status`, `method`, `pool`, `can_buy`, `can_sell`, `buy_tax`, `sell_tax`, `buy_gas`, `sell_gas`, and `note`. Existing v1.3.0 fields are unchanged.
- Fold verified simulation findings into `verdict`: failed buy or sell is `HIGH_RISK`; buy or sell tax `>= 25` or combined tax `>= 30` is `HIGH_RISK`; tax `>= 10` is at least `ELEVATED_RISK`. Unchecked simulation does not fabricate a failure.
- Keep `LOW_RISK | ELEVATED_RISK | HIGH_RISK | INSUFFICIENT_DATA` ratings and the existing non-advice disclaimer. Paid route count stays 15. Bump the service version to 1.4.0.

## 1.3.0

- Add a top-level `verdict` object on `GET /pre-trade`: `rating` (`LOW_RISK` | `ELEVATED_RISK` | `HIGH_RISK` | `INSUFFICIENT_DATA`), `confidence`, verifiable on-chain technical `reasons`, and disclaimer `Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety.`
- Add `GET /pre-trade?trial=true` (or header `X-Trial: true`) with 3 free calls per client IP per UTC day. Default unpaid `GET /pre-trade` still returns HTTP 402. Exhausted trial quota returns HTTP 402 with `trialExhausted: true`. Trial responses include `trial: { remaining, limit: 3, resetUtc }`. Client IPs are stored only as SHA-256 hashes with a per-process salt.
- Expose remote Streamable HTTP MCP at `POST /mcp` and `GET /mcp` with JSON-RPC 2.0 `initialize`, `notifications/initialized`, `tools/list`, and `tools/call`. Free tools: `list_routes`, `check_health`, `pre_trade_trial`.
- Publish a Google A2A Agent Card at `GET /.well-known/agent.json`.
- Add the `x402-tools-agentkit` package in `packages/x402-tools-agentkit/` with `x402ToolsActionProvider()`.
- Document the free trial, remote MCP URL, and Agent Card in `/`, `/llms.txt`, `/openapi.json`, and `README.md`. State that `x402-tools` and `x402-tools-agentkit` are independent unofficial third-party tools, not affiliated with Coinbase, Anthropic, or Google. Bump the service version to 1.3.0.

## 1.2.0

- Add `GET /pre-trade` at `$0.01` (10000 atomic USDC on Base). One call returns on-chain USD price, DEX liquidity, safety screen, gas, and `screenSummary` for `chain` plus token `address` on Base, Ethereum, BSC, Arbitrum, Polygon, and Solana.
- Add `GET /tx` at `$0.005` (5000 atomic USDC on Base). Returns confirmed/failed/pending status, block or slot, from/to, native value, fee in native units and USD via Chainlink, and decoded ERC-20 Transfer logs from public JSON-RPC.
- Wire both routes into the x402 paywall, Bazaar discovery metadata, `discovery.mjs`, `llms.txt`, `openapi.json`, the homepage, MCP catalog/server, and `scripts/index-bazaar.mjs`.
- Add copy-paste 30-second install snippets for Claude Desktop, Cursor, and a Node.js `@x402/fetch` paid call.
- Document `/stats` latency and payer fields, Render free-tier cold starts, and revenue triggers for an always-on upgrade in `docs/baseline-and-upgrade-triggers.md`.
- Fix `GET /bazaar-status`, which returned HTTP 502 with `fetchJson is not defined` after the on-chain rewrite. The route now uses native `fetch` against the public Coinbase CDP Bazaar merchant discovery endpoint.

## 1.1.4

- Lower `GET /price` and `GET /gas` from `$0.01` (10000 atomic USDC) to `$0.002` (2000 atomic USDC on Base `eip155:8453`). The other 11 paid routes keep their previous prices.
- Expand `GET /stats` with unique payer counts (`allTime`, `last7d`), repeat payers across 2+ UTC days, paid calls per route, paid-call latency `p50Ms`/`p95Ms`, and a `persistenceNote` that Render free-tier stats reset on restart or spin-down.
- Keep upstream TTL caching in the 60–300 second range with the existing 750-entry LRU bound: 60s for price, gas, DEX, trending, and new pairs; 180s for safety, liquidity, audit, wallet, and launches.
- Replace restricted third-party market and safety APIs with public JSON-RPC, Chainlink AggregatorV3 feeds, and on-chain DEX factory/pool/log reads. Route descriptions, discovery documents, and MCP metadata now describe those on-chain sources.
- Drop PublicNode RPC URLs, use official or env-overridable public RPC endpoints, and frame `/audit` and `/deep-audit` verdicts as automated on-chain data screens rather than financial or investment advice.

## 1.1.3

- Settle Base mainnet `exact` payments through the Coinbase CDP Facilitator when `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` are set, with PayAI as the fallback facilitator.
- Keep PayAI-only settlement when either CDP environment variable is missing, so local runs, tests, and deploys without keys continue to work.
- Confirm Bazaar discovery metadata on all 13 paid routes and keep route, MCP, and discovery descriptions factual: returned fields, accepted inputs, and USDC cost.
- Document `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET`, CDP Facilitator settlement, and Coinbase CDP Bazaar / Agentic.Market discovery.
- Add `.env.example` with empty CDP credential placeholders. `.env` remains gitignored.
