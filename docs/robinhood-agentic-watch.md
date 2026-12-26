# Robinhood agentic trading watch

This note records public information as of 26 December 2026. It is a readiness note only. x402-tools does not integrate with Robinhood accounts, order placement, or the Robinhood Trading MCP.

## What launched

On 17 December 2026, Robinhood announced agentic trading connectors for Muse, ChatGPT, and Grok Bot. Customers can connect those agents to the Robinhood Trading Model Context Protocol (MCP) server to research assets, review a portfolio, and propose or place trades.

Public Robinhood pages describe:

- A dedicated agentic account, separate from the rest of a customer's portfolio.
- Human approval for trades through the Muse connector and the ChatGPT plugin.
- An optional human-approval setting for Grok Bot.
- Trading MCP support for equities, options, and crypto, with crypto limited to currency pairs Robinhood already lists and unavailable in some states, including New York.
- Agents cannot open a Robinhood Crypto account, and they cannot transfer, stake, or lend crypto.

Sources:

- https://robinhood.com/newsroom/robinhood-muse-chatgpt-grokbot/
- https://robinhood.com/us/en/support/articles/trading-with-your-agent/

Robinhood Chain (`4663`) is a separate public L2. Official docs publish WETH, USDG, and tokenized stock contract addresses, plus a live asset registry at `https://api.robinhood.com/rhj/assets`.

## What is public vs unknown for crypto

Public:

- Robinhood's brokerage agent flow can place listed crypto orders inside an agentic or MCP account after the customer enables crypto.
- Robinhood Chain publishes official token contracts and public JSON-RPC.
- x402-tools already reads Robinhood Chain and Ink from public RPC, Chainlink ETH/USD, Uniswap pools, and documented launchpads.

Unknown from the public pages above:

- Whether Robinhood agents can call arbitrary third-party HTTPS tools such as `https://x402-tools.onrender.com/pre-trade`.
- Whether Robinhood Chain token addresses, rather than brokerage crypto pairs, are in scope for agent orders.
- Any private partner program, allowlist, or paid listing path for outside risk screens.

## What x402-tools would be ready to plug into

If Robinhood later opens a public tool, MCP, or HTTPS hook for outside market data, x402-tools already has:

- `GET /pre-trade` for Base, Ethereum, BSC, Arbitrum, Polygon, Solana, Robinhood Chain, and Ink.
- Free `GET /pre-trade?trial=true` and `GET /preview`.
- MCP at `npx -y x402-tools` and remote MCP at `https://x402-tools.onrender.com/mcp`.
- An ERC-8257 manifest at `GET /.well-known/ai-tool/pre-trade.json`.

No Robinhood account integration is built in this release.
