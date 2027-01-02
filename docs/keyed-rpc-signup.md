# Keyed RPC signup

Patric does this himself. Do not paste keys into chat, code, or commits. Put keys only in Render environment settings.

The service already tries `BASE_RPC_URL`, `ROBINHOOD_RPC_URL`, and `INK_RPC_URL` first when those settings are present. Public servers stay as fallback.

## Recommended free plan

Alchemy has a continuing free plan: 30 million compute units a month, about 15 requests a second. Alchemy lists Base, Robinhood Chain, and Ink mainnet RPC. Checked 2 January 2027: [supported chains](https://www.alchemy.com/docs/reference/node-supported-chains), [pricing](https://www.alchemy.com/pricing).

QuickNode Base, Robinhood Chain, and Ink support is a 1-month free trial, then a paid plan. Do not start a paid plan unless Patric approves.

## Copy-paste steps for Patric

1. Open https://dashboard.alchemy.com/signup and create the free account.
2. Create three apps: Base mainnet, Robinhood Chain mainnet, and Ink mainnet.
3. Copy each HTTPS URL. Each URL contains the key. Do not send the URLs in chat.
4. In Render, open service `x402-tools`, then Environment.
5. Add:
   - `BASE_RPC_URL` = the Base HTTPS URL
   - `ROBINHOOD_RPC_URL` = the Robinhood Chain HTTPS URL
   - `INK_RPC_URL` = the Ink HTTPS URL
6. Save. Render will redeploy. After it is live, https://x402-tools.onrender.com/status should still show public fallbacks. A keyed URL is shown only as the host plus `/[redacted]`. The full URL is not printed.

## When the $7 Render plan is worth considering

Do not upgrade now. Patric decides.

Consider the $7 plan only if one of these is true:

- The shop is earning over about $10 a month.
- A business partner is signing and needs the free instance not to sleep.
- `/status` p95 or data-server errors keep slipping on the free plan.
