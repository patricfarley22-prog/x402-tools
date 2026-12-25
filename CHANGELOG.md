# Changelog

## 1.1.3

- Settle Base mainnet `exact` payments through the Coinbase CDP Facilitator when `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` are set, with PayAI as the fallback facilitator.
- Keep PayAI-only settlement when either CDP environment variable is missing, so local runs, tests, and deploys without keys continue to work.
- Confirm Bazaar discovery metadata on all 13 paid routes and keep route, MCP, and discovery descriptions factual: returned fields, accepted inputs, and USDC cost.
- Document `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET`, CDP Facilitator settlement, and Coinbase CDP Bazaar / Agentic.Market discovery.
- Add `.env.example` with empty CDP credential placeholders. `.env` remains gitignored.
