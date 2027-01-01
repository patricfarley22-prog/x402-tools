# Research note: agent trust check

Research only. Nothing in this note is built. Date: 1 January 2027.

## Idea

A future free or paid route could report what public records exist for an agent or an x402 seller: whether an ERC-8004 identity is registered, what reputation or validation records are on-chain, and whether the advertised payTo has received matching payments. The output would be a factual record list. It would not say that a seller is trustworthy.

## What data exists

- ERC-8004 Identity Registry on Base: `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`. The registry stores an agent id and an agent URI. Spec: https://eips.ethereum.org/EIPS/eip-8004. Official address list: https://github.com/erc-8004/erc-8004-contracts
- ERC-8004 Reputation Registry on Base: `0x8004BAa17C55a88189AE136b182e5fdA19dE9b63`. Feedback is public and can be posted by many wallets. A count of feedback is not proof of delivery.
- Validation Registry: the official contracts README lists Identity and Reputation addresses for Base. This note does not treat a third-party explorer address as official.
- On-chain payment history: USDC `Transfer` logs to a seller payTo can be read from free public Base RPCs. A payment shows that USDC moved. It does not show that the JSON response was correct.
- x402-tools already publishes a signing public key at `/.well-known/x402-tools-signing-key` and terms at `/terms`. A future check could confirm that a receipt signature matches that key.

## What is allowed to use

Public chain reads and a seller's own published registration file are public data. A check should not scrape private accounts, store personal data, or treat a wallet address as a person's identity. Feedback text from strangers should be shown as posted text, not as a finding.

## Cost

Target is $0. Base public RPCs and the published registration file are enough for a first version. Paid indexers are not required.

## Limits

An unregistered agent can still be a real seller. A registered agent can still fail to deliver. Missing data should be reported as missing data.
