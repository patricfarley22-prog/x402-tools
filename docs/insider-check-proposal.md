# GET /insider-check

Patric approved this route on 2 January 2027. It is a paid x402 route at $0.04 per call (40,000 atomic USDC on Base). It has no free trial.

## What the report returns

For one token on Base, Robinhood Chain, or Ink:

- Pons V2 snipe-tax exemption count and the share of supply those wallets bought in the first two minutes
- Same-transaction and same-block bundle share
- Linked early-buyer clusters and the largest cluster's supply share
- Fresh-wallet early buyers, when the public RPC can read the nonce at launch
- Ring link: none, weak, or strong, with explorer transaction links and the public report link
- A signed receipt, using the same signing key as other paid checks

A strong ring link is worded as linked to wallets named in a public report, with the source link.

## Price

$0.04 per check.

A Pons V2 check uses about 50 to 75 public JSON-RPC calls. The route has its own per-chain daily RPC budget. The cash cost to serve is the free Render instance plus the facilitator fee on the payment.

## Payment

Unpaid requests return HTTP 402. Payment is settled before the response. A replayed payment is rejected. Other paid route prices are unchanged.
