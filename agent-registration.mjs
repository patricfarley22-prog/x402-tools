// ERC-8004 registration file for x402-tools.
// Spec: https://eips.ethereum.org/EIPS/eip-8004
// Base agentId 1244996 was registered on 2027-01-01.

export const BASE_IDENTITY_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
export const BASE_REPUTATION_REGISTRY = "0x8004BAa17C55a88189AE136b182e5fdA19dE9b63";

export function agentRegistrationFile({
  publicBaseUrl = "https://x402-tools.onrender.com",
  agentId = 1244996,
} = {}) {
  const base = String(publicBaseUrl || "https://x402-tools.onrender.com").replace(/\/$/, "");
  const registrations = [];
  if (agentId != null && String(agentId).trim() !== "") {
    registrations.push({
      agentId: Number(agentId),
      agentRegistry: "eip155:8453:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
    });
  }
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "x402-tools",
    description:
      "Paid crypto data APIs for AI agents. Nineteen x402 routes settle native USDC on Base to 0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb. Checks are information only. Terms: " +
      `${base}/terms`,
    image: `${base}/logo.png`,
    services: [
      { name: "web", endpoint: `${base}/` },
      { name: "A2A", endpoint: `${base}/.well-known/agent.json`, version: "0.3.0" },
      { name: "MCP", endpoint: `${base}/mcp`, version: "2025-06-18" },
      { name: "x402", endpoint: `${base}/.well-known/x402`, version: "2" },
      { name: "terms", endpoint: `${base}/terms` },
      { name: "signing-key", endpoint: `${base}/.well-known/x402-tools-signing-key` },
    ],
    x402Support: true,
    active: true,
    registrations,
    supportedTrust: ["reputation"],
    payment: {
      protocol: "x402",
      network: "eip155:8453",
      asset: "USDC",
      payTo: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
    },
  };
}
