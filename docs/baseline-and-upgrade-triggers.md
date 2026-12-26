# Uptime and latency baseline

This note is for operators of the live storefront at `https://x402-tools.onrender.com`. It explains how to read `GET /stats`, what Render free-tier cold starts do to those numbers, and when organic revenue is enough to justify an always-on instance.

## Read `GET /stats`

`GET /stats` is free, returns JSON, and sets `Cache-Control: no-store`. It never includes payer addresses, IP addresses, or secrets.

```bash
curl -s "https://x402-tools.onrender.com/stats"
```

Useful fields:

| Field | Meaning |
| --- | --- |
| `uptimeSeconds` | Seconds since this process started. A small value after a quiet period usually means the free instance spun down and cold-started. |
| `latency.p50Ms` / `latency.p95Ms` | Rolling request latency across recent hits, including free discovery and unpaid 402s. |
| `paidLatency.p50Ms` / `paidLatency.p95Ms` | Rolling latency of paid HTTP 200 responses only. |
| `uniquePayers.allTime` | Distinct route-priced Base USDC payer wallets into `payTo`, from the on-chain snapshot plus newer transfers. |
| `uniquePayers.last7d` | Distinct route-priced payer wallets seen in the last 7 days of those transfers. |
| `repeatPayers` | Wallets that paid on 2 or more UTC days since this process started. |
| `paidCallsByRoute` | Paid HTTP 200 count per paid path, including `/pre-trade` and `/tx`. |
| `totals.estimatedRevenueUsd` | Sum of `paid200 * priceUsd` since boot. |
| `totals.conversionRatePct` | Paid 200s divided by unpaid 402s plus paid 200s. |
| `persistenceNote` | Reminder that these counters live in memory. |

Paying-wallet funnel counts and `uniquePayers` are rebuilt from Base USDC transfers into `payTo` after a restart. A restart, deploy, or spin-down still resets since-boot `paidCallsByRoute`, latency windows, and `estimatedRevenueUsd`.

## Render free-tier cold starts

The current deploy target is a Render free web service. Free web services spin down after about 15 minutes of inactivity. The next request cold-starts the Node process.

What that does to the baseline:

- The first request after idle can take several seconds while the instance boots, loads the paywall, and opens RPC connections.
- `uptimeSeconds` drops back near zero.
- In-memory `/stats` counters reset, so a later snapshot can look quieter than the previous one even if buyers kept calling.
- Paid-call `p50Ms` / `p95Ms` include that cold-start tax whenever a buyer is the first request after idle.

Render documents that a Free web service stays running when it receives inbound traffic at least every 15 minutes. A scheduled GitHub Action that requests `GET /health` every 10 minutes is inbound traffic, and Render's free-tier docs do not prohibit that ping. One always-awake Free service uses 24 × 31 = 744 hours in a 31-day month, which fits inside the 750 Free instance hours. A second Free web service would exceed the monthly allowance. `/robots.txt` must not be used for this ping: while a Free service is spun down, Render answers that path without waking the instance.

A practical baseline on the free tier:

1. Hit `GET /health` and note `uptimeSeconds` and `version`.
2. Hit `GET /stats` and record `latency.p50Ms`, `latency.p95Ms`, `paidLatency.p50Ms`, `paidLatency.p95Ms`, `uniquePayers`, `repeatPayers`, and `paidCallsByRoute`.
3. If `uptimeSeconds` is under a few minutes, wait for a warm instance and sample again before judging latency.
4. Compare warm `paidLatency.p95Ms` against the 12 second request budget used by paid handlers.

Warm paid calls should stay well under that 12 second budget. Cold starts are an availability issue, not a handler bug.

## Revenue triggers for upgrading later

Keep the $0 free Render tier while the service is proving demand. Upgrade only when organic outside revenue can carry the always-on cost.

Suggested trigger:

- Stay on the free tier until organic outside revenue sustains **at least $15–$20 per month**.
- Organic outside revenue means settled paid calls from wallets that are not the operator indexing Bazaar or running local tests.
- Use `totals.estimatedRevenueUsd` only as a since-boot hint. Because free-tier stats reset, confirm monthly revenue from the Base `payTo` wallet history: `0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb`.
- After that revenue holds for a full month, upgrade to an always-on Render instance at about **$7 per month**. That removes free-tier spin-down and the cold-start delay on the first paid call after idle.

## What the $7/month always-on plan would change

Render's paid Starter compute plan (`0.5c-512mb`, legacy name Starter) is listed at **$7 per month**. Paid compute plans do not spin down after 15 minutes of idle time. The shop would stay warm, so the first bot call after a quiet period would not wait for the documented ~1 minute Free-tier spin-up. In-memory `/stats`, `/status`, cache, and trial counters would also survive idle gaps, though they would still reset on deploy or restart. The $7 plan is optional and is not required to keep using the current $0 Free tier.

Do not upgrade on unpaid 402 volume alone. Unpaid challenges are useful discovery signals, but they do not pay the always-on bill.

Until the trigger is met, keep sampling warm `/stats`, keep the service on the free tier, and keep paid routes priced in native USDC on Base.
