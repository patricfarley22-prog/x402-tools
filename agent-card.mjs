import { PAID_ROUTES } from "./discovery.mjs";
import { AFFILIATION_NOTICE } from "./affiliation.mjs";

export function agentCard({ publicBaseUrl, version = "1.12.1" }) {
  const base = String(publicBaseUrl || "https://x402-tools.onrender.com").replace(/\/$/, "");
  const paidSkills = PAID_ROUTES.map((route) => ({
    id: route.path.replace(/^\//, "").replaceAll("/", "-"),
    name: route.summary,
    description: route.description,
    tags: ["x402", "paid", "base-usdc", "on-chain"],
    examples: [`GET ${base}${route.path}`],
    inputModes: ["application/json"],
    outputModes: ["application/json"],
  }));

  return {
    protocolVersion: "0.3.0",
    name: "x402-tools",
    description:
      `Paid crypto data APIs for AI agents. Fifteen x402 routes settle native USDC on Base. Remote MCP is at /mcp. GET /pre-trade?trial=true allows 3 free calls per IP per UTC day. ${AFFILIATION_NOTICE}`,
    url: `${base}/mcp`,
    preferredTransport: "HTTP+JSON",
    additionalInterfaces: [
      { url: `${base}/mcp`, transport: "HTTP+JSON" },
      { url: `${base}/.well-known/x402`, transport: "HTTP+JSON" },
    ],
    provider: {
      organization: "Patric's x402 Tools",
      url: base,
    },
    version,
    documentationUrl: `${base}/llms.txt`,
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json", "text/plain"],
    skills: [
      {
        id: "pre-trade-trial",
        name: "Pre-trade trial verdict",
        description:
          "GET /pre-trade?trial=true returns price, liquidity, safety, gas, screenSummary, and verdict.rating LOW_RISK, ELEVATED_RISK, HIGH_RISK, or INSUFFICIENT_DATA. Limit 3 calls per client IP per UTC day. Default unpaid GET /pre-trade stays HTTP 402.",
        tags: ["pre-trade", "trial", "verdict", "on-chain"],
        examples: [`GET ${base}/pre-trade?trial=true&chain=base&address=0x4200000000000000000000000000000000000006`],
      },
      {
        id: "remote-mcp",
        name: "Remote Streamable HTTP MCP",
        description:
          "POST /mcp accepts MCP JSON-RPC 2.0 initialize, notifications/initialized, tools/list, and tools/call. Free tools: list_routes, check_health, pre_trade_trial.",
        tags: ["mcp", "remote", "streamable-http"],
        examples: [`POST ${base}/mcp`],
      },
      {
        id: "x402-discovery",
        name: "x402 discovery",
        description: "GET /.well-known/x402 lists all 16 paid routes, prices, payTo, and Bazaar metadata.",
        tags: ["x402", "discovery"],
        examples: [`GET ${base}/.well-known/x402`],
      },
      ...paidSkills,
    ],
    x402: {
      version: "1.12.1",
      paidRoutes: PAID_ROUTES.map((route) => ({
        path: route.path,
        price: route.price,
        atomic: route.atomic,
        url: `${base}${route.path}`,
      })),
      discovery: `${base}/.well-known/x402`,
      mcp: `${base}/mcp`,
      trial: `${base}/pre-trade?trial=true`,
    },
    affiliation: AFFILIATION_NOTICE,
  };
}
