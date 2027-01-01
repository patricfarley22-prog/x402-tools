# Outcome definitions

Locked: 2027-01-01
Commit: 6ffc864edfc6b3cd86d61ee6b85c34133bb4cf2c

These rules grade what happened to a token after a check. They are locked before any regrade and before any verdict change. Do not change a definition after looking at results.

A missing price, liquidity, sell, or wallet-sale reading is `UNKNOWN`. Missing data is never `RUG`.

## Windows

Check each logged token at two windows:

- 24 hours after the check timestamp
- 7 days after the check timestamp

If a window has not elapsed yet, that window stays unresolved. Do not fill it with a later reading and call it a 24-hour or 7-day result.

## Buckets

### RUG

Mark `RUG` when any one of these is true inside the window:

1. 80% or more of the check-time liquidity is gone. Current liquidity is at or below 20% of baseline liquidity.
2. Selling becomes impossible. That includes a failed sell simulation, a honeypot, or sell tax raised above 50%.
3. The deployer wallet, or top wallets linked to the deployer, sell 30% or more of total supply inside the window.

If the reading needed for a rule is missing, that rule does not fire. If no rule can be evaluated and the other buckets also cannot be evaluated, the bucket is `UNKNOWN`.

### DIED

Mark `DIED` when all of these are true:

1. Price fell 80% or more from the check-time price.
2. Liquidity stayed. Less than 80% of baseline liquidity was removed.
3. Selling still worked.

`DIED` is a normal meme-coin outcome. It is reported separately. It is not a miss.

### ALIVE

Mark `ALIVE` for every resolved case that is not `RUG` and not `DIED`.

### UNKNOWN

Mark `UNKNOWN` when the window has elapsed but the readings needed to choose `RUG`, `DIED`, or `ALIVE` are missing. `UNKNOWN` is never counted as `RUG`.

## Miss rule

Only `RUG` counts as a miss for a rating.

A `LOW_RISK` check is a miss only when the later bucket is `RUG`.

`DIED`, `ALIVE`, and `UNKNOWN` are not misses.

## What these buckets are not

These buckets describe later on-chain readings. They are not a rating, not a trade signal, and not financial advice.
