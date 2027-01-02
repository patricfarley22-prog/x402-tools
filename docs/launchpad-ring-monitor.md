# Launchpad ring monitor

Design only. This feed is not live.

## What a launchpad would receive

For every new launch on that launchpad:

- Launch transaction and token address
- Snipe-tax exemption count, when the launchpad records exemptions
- Share of supply bought by exempt wallets in the first two minutes
- Bundled supply share from same-transaction or same-block buys
- Linked cluster count and the largest cluster's supply share
- Ring link: none, weak, or strong
- Evidence links: explorer transactions and the public report, when a stored wallet matches

Delivery options:

- JSON feed: `GET` a signed snapshot of launches screened in the last hour
- Webhook: POST the same JSON when a launch is screened
- Weekly summary: counts of launches screened, launches with exempt wallets buying at least 20% of supply, launches with a largest cluster at least 30%, and launches with a strong ring link

## Wording

The feed states on-chain observations. It does not label a wallet, person, or project. When a wallet matches ring memory, the line is "linked to wallets named in a public report," followed by the report URL.

## Limits

Screening uses public JSON-RPC. Deep funding reads stay on Robinhood Chain unless the caller is a paying check. Wallet-funding lookups are cached. Usage is shown on `/status`.
