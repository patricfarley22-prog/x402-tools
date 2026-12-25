# Changelog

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
