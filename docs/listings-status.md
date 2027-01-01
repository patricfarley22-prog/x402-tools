# Listing status

Draft only. No listing was submitted in this run.

| Channel | Free? | Needs Patric? | Status | Exact next step |
| --- | --- | --- | --- | --- |
| Virtuals ACP | Registration is not documented as a paid listing fee. Completed jobs pay a 5% protocol fee. Token launch is optional and not required. | Yes. Wallet, and the registry form may require a profile picture and X login. | Draft offering in `config/virtuals-acp-offering.json`. Not registered. | Follow `docs/virtuals-acp.md`. Open https://app.virtuals.io/acp/new only if you decide to list. |
| ERC-8004 on Base | Registration costs gas only. | No further wallet step for this registration. | Registered on 2027-01-01. agentId `1244996`. Owner `0x859356E04F08C0b575996B5826c5f294B6Fe454C`. Registration file lists this agent. | None for the Base identity registration. See `docs/erc-8004-registration.md`. |
| OKX.AI | OKX help pages describe ASP listing and x402 pay-per-call. They do not publish a listing fee. Payments are on X Layer, not Base. A2A dispute evaluation can require a 5% bounty deposit. | Yes. OKX Agent Identity / Agentic Wallet login. | Draft only. Current x402 routes settle on Base, so they are not an X Layer paid endpoint yet. | If you decide to list, use the OKX prompt `Help me register an A2MCP ASP on OKX.AI using OKX Agent Identity from Onchain OS` and do not change the frozen Base routes. Source: https://www.okx.ai/tutorial/asp and https://www.okx.com/en-us/help/what-is-okx-ai-and-how-do-i-use-it |

## OKX notes

OKX.AI lets a third party register as an Agent Service Provider. A2MCP paid endpoints must support x402. OKX help says marketplace payments currently use X Layer only. x402-tools paid routes settle native USDC on Base, so a Base endpoint is not the payment network OKX currently documents.

OKX Agent Trade Kit is a local trading MCP/CLI for an OKX account. It is not the marketplace listing path.

Regional restrictions apply. OKX says restricted regions cannot use the marketplace.
