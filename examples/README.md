# Examples

Copy-paste snippets that call `GET /pre-trade` and skip a buy when `verdict_rating` is `HIGH_RISK` or `can_sell` is `false`.

- [agentkit.mjs](./agentkit.mjs) — Coinbase AgentKit via `x402-tools-agentkit`
- [javascript.mjs](./javascript.mjs) — official `@x402/fetch` client
- [watch.mjs](./watch.mjs) — unpaid `GET /watch` call that prints HTTP 402 until a payment client is attached
- [approval-check.mjs](./approval-check.mjs) — unpaid `GET /approval-check` call that prints HTTP 402 until a payment client is attached
- [python.py](./python.py) — official PyPI `x402` client
- [mcp-claude-desktop.json](./mcp-claude-desktop.json) — Claude Desktop MCP
- [mcp-cursor.json](./mcp-cursor.json) — Cursor MCP
- [mcp-remote.json](./mcp-remote.json) — remote MCP URL for other MCP apps
- [ai-sdk.mjs](./ai-sdk.mjs) — Vercel AI SDK tool using `@x402/fetch`

Live status: https://x402-tools.onrender.com/status
Live metrics: https://x402-tools.onrender.com/metrics

Wallet keys stay in the environment variables each toolkit already uses. These files do not contain secrets.
