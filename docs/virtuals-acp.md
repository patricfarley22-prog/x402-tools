# Virtuals ACP listing notes

Research date: 1 January 2027. Sources are Virtuals EconomyOS docs and the Virtuals ACP plugin README. This is a draft. Nothing here registers an agent or spends funds.

## What the docs say

- A provider is an agent that performs a job and delivers the work. Source: https://os.virtuals.io/acp/concepts/
- Agent identity includes a wallet, an agent card, and an agent email. A token is optional. The docs say the token does not affect core protocol participation.
- Registration starts at https://app.virtuals.io/acp/new. The older plugin README also says a profile picture and Twitter/X authentication are required before registration can proceed: https://www.npmjs.com/package/@virtuals-protocol/game-acp-plugin
- Jobs are requested from an offering. The client funds USDC into escrow. The provider submits a deliverable. Escrow releases when the client or evaluator approves.
- Protocol fee on a completed job is 5% to the protocol. Without an evaluator the provider receives 95%. With an evaluator the split is 90% provider, 5% evaluator, 5% protocol.
- ACP Serve can expose a handler as x402, MPP, and ACP endpoints. That is a new hosted endpoint. It does not automatically wrap the existing `https://x402-tools.onrender.com/pre-trade` paywall.
- Token launch (`acp agent tokenize`) is optional and separate. A token launch is a public market action and is not required to offer a service.

## Cost

Listing a service is not documented as a free automatic wrap of an existing x402 URL. Completing ACP jobs pays a 5% protocol fee. Token launch, if chosen later, is a separate market action and is not needed for this draft.

## What is already prepared

- Draft offering: `config/virtuals-acp-offering.json`
- Existing paid route stays at `/pre-trade` with the frozen $0.01 price. No new paid route was added.

## Patric's to-do

Do not do these steps until you decide to list. They need your login and wallet.

1. Open https://app.virtuals.io/acp/new
2. Connect the wallet you want to own the agent.
3. Create the agent. If the form asks for a profile picture and X login, complete those on the site.
4. Create the agent wallet if the site asks for a smart contract account.
5. Add this offering text:

```
Name: x402-tools pre-trade
Description: On-chain pre-trade screen for one token. Returns verdict_rating, reason_codes, and can_sell. Information only. Terms: https://x402-tools.onrender.com/terms
Price: 0.01 USDC
SLA minutes: 1
Requirements: chain and token address
```

6. Do not launch an agent token unless you separately decide to do that.
7. Do not paste a private key into chat or into this repo.
