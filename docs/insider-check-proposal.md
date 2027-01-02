# Proposed GET /insider-check

This route is not live. `GET /insider-check` returns HTTP 503 and is not listed as a paid route. Key insider flags are already folded into `GET /pre-trade` at the current $0.01 price.

## What the full report would return

For one token on Base, Robinhood Chain, or Ink:

- Pons V2 snipe-tax exemption count and the share of supply those wallets bought in the first two minutes
- Same-transaction and same-block bundle share
- Linked early-buyer clusters and the largest cluster's supply share
- Fresh-wallet early buyers, when the public RPC can read the nonce at launch
- Ring link: none, weak, or strong, with explorer transaction links and the public report link
- A signed receipt, using the same signing key as other paid checks

## Proposed price

$0.04 per check.

Measured cost on the public Robinhood Chain RPC: about 50 to 75 JSON-RPC calls for a Pons V2 launch, mostly block reads used to find the launch block and a short funding window. At a $0 budget those calls use the free public endpoint. The cash cost to serve is the Render instance time already paid for by the shop, plus the facilitator's fee on the payment.

Coinbase's facilitator fee, after the free monthly allowance, has been $0.001 per settled payment. At $0.04, that fee is 2.5% of the price. The rest covers the extra RPC work beyond `/pre-trade`.

$0.03 would still clear a $0.001 fee. $0.05 leaves more room if a keyed RPC is added later. $0.04 sits in the middle of the requested range.

Do not enable this route until Patric approves the price.
