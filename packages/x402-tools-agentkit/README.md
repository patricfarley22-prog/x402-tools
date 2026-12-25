# x402-tools-agentkit

Unofficial AgentKit-compatible action provider for [Patric's x402 Tools](https://x402-tools.onrender.com). MIT licensed. No paid API keys.

`x402-tools` and `x402-tools-agentkit` are independent, unofficial third-party tools compatible with AgentKit, MCP, and A2A. They are not affiliated with, sponsored by, or endorsed by Coinbase, Anthropic, or Google.

This package never reads, stores, or logs private keys. Paid calls require a caller-supplied `paymentFetch`.

`pre_trade_verdict` calls `GET /pre-trade?trial=true` by default (3 free calls per IP per UTC day). The verdict rating is `LOW_RISK`, `ELEVATED_RISK`, `HIGH_RISK`, or `INSUFFICIENT_DATA`.

## Install

```bash
npm install x402-tools-agentkit @coinbase/agentkit
```

## Example

```js
import { AgentKit } from "@coinbase/agentkit";
import { x402ToolsActionProvider } from "x402-tools-agentkit";

const agentkit = await AgentKit.from({
  walletProvider,
  actionProviders: [
    x402ToolsActionProvider(),
  ],
});
```

Paid mode with a caller-wrapped fetch. The action provider never receives the private key:

```js
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const account = privateKeyToAccount(process.env.BUYER_PRIVATE_KEY);
const paymentFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
});

x402ToolsActionProvider({ paymentFetch });
```

## Actions

| Action | Purpose |
| --- | --- |
| `pre_trade_verdict` | Pre-trade combo plus `LOW_RISK` / `ELEVATED_RISK` / `HIGH_RISK` / `INSUFFICIENT_DATA` rating |
| `token_price` | `GET /price` |
| `gas_snapshot` | `GET /gas` |
| `tx_lookup` | `GET /tx` |
| `list_x402_tools` | Free `GET /.well-known/x402` catalog |

Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety.
