// ERC-8257 / OpenSea ToolRegistry manifest for GET /pre-trade.
// Served at /.well-known/ai-tool/pre-trade.json. Not registered on-chain here.

export function preTradeToolManifest({
  publicBaseUrl = "https://x402-tools.onrender.com",
  version = "1.12.1",
  creatorAddress = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
} = {}) {
  const origin = String(publicBaseUrl || "https://x402-tools.onrender.com").replace(/\/$/, "");
  return {
    type: "https://ercs.ethereum.org/ERCS/erc-8257#tool-manifest-v1",
    name: "x402-tools-pre-trade",
    description:
      "Returns on-chain pre-trade JSON for a token: price, liquidity, safety, gas, buy/sell simulation, deployer history, LP lock status, launchpad signals, verdict_rating, and reason_codes. Ratings are LOW_RISK, ELEVATED_RISK, HIGH_RISK, or INSUFFICIENT_DATA. Paid calls cost 0.01 USDC on Base. A free trial is available at the same path with trial=true.",
    endpoint: `${origin}/pre-trade`,
    inputs: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name",
          enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana", "robinhood", "ink"],
        },
        address: { type: "string", description: "Token contract or Solana mint" },
        trial: { type: "boolean", description: "Use the free trial quota when true" },
      },
      required: ["chain", "address"],
    },
    outputs: {
      type: "object",
      properties: {
        schema_version: { type: "string" },
        verdict_rating: { type: "string" },
        reason_codes: { type: "array", items: { type: "string" } },
        can_sell: { type: ["boolean", "null"] },
        launchpad: { type: "object" },
      },
    },
    version,
    image: `${origin}/logo.png`,
    tags: ["defi", "trading", "security", "onchain"],
    pricing: [
      {
        amount: "10000",
        asset: "eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        recipient: "eip155:8453:0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
        protocol: "x402",
      },
    ],
    creatorAddress: String(creatorAddress || "").toLowerCase(),
    termsOfService: `${origin}/terms`,
  };
}
