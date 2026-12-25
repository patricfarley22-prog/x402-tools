export const DEFAULT_BASE_URL = "https://x402-tools.onrender.com";
export const AFFILIATION_NOTICE =
  "x402-tools and x402-tools-agentkit are independent, unofficial third-party tools compatible with AgentKit, MCP, and A2A. They are not affiliated with, sponsored by, or endorsed by Coinbase, Anthropic, or Google.";

function schema(required = []) {
  return {
    parse(args) {
      const value = args && typeof args === "object" ? args : {};
      for (const key of required) {
        if (value[key] === undefined || value[key] === null || String(value[key]).trim() === "") {
          throw new Error(`Missing required argument: ${key}`);
        }
      }
      return value;
    },
    safeParse(args) {
      try {
        return { success: true, data: this.parse(args) };
      } catch (error) {
        return { success: false, error };
      }
    },
  };
}

function resolveBaseUrl(options) {
  return String(options.baseUrl || process.env.X402_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, "");
}

async function readBody(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function requestJson(url, { fetchImpl } = {}) {
  const res = await fetchImpl(url, { method: "GET", headers: { accept: "application/json" } });
  const body = await readBody(res);
  return { res, body };
}

export function x402ToolsActionProvider(options = {}) {
  const baseUrl = resolveBaseUrl(options);
  const fetchImpl = options.fetch || fetch;
  const paymentFetch = typeof options.paymentFetch === "function" ? options.paymentFetch : null;

  async function callPaidOrFree(path, { trial = false } = {}) {
    const url = `${baseUrl}${path}`;
    if (paymentFetch && !trial) {
      const { res, body } = await requestJson(url, { fetchImpl: paymentFetch });
      return JSON.stringify({ status: res.status, url, paid: res.ok, affiliation: AFFILIATION_NOTICE, result: body });
    }
    const { res, body } = await requestJson(url, { fetchImpl });
    if (res.status === 402) {
      return JSON.stringify({
        status: 402,
        url,
        paymentRequired: true,
        affiliation: AFFILIATION_NOTICE,
        hint: "Pass paymentFetch for paid routes, or use /pre-trade?trial=true for the free verdict quota.",
        result: body,
      });
    }
    return JSON.stringify({ status: res.status, url, affiliation: AFFILIATION_NOTICE, result: body });
  }

  const actions = [
    {
      name: "pre_trade_verdict",
      description:
        "Returns the x402-tools pre-trade LOW_RISK / ELEVATED_RISK / HIGH_RISK / INSUFFICIENT_DATA rating. Uses GET /pre-trade?trial=true when paymentFetch is not configured. Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety.",
      schema: schema(["chain", "address"]),
      invoke: async (args) => {
        const chain = encodeURIComponent(String(args.chain));
        const address = encodeURIComponent(String(args.address));
        if (paymentFetch) {
          return callPaidOrFree(`/pre-trade?chain=${chain}&address=${address}`);
        }
        return callPaidOrFree(`/pre-trade?trial=true&chain=${chain}&address=${address}`, { trial: true });
      },
    },
    {
      name: "token_price",
      description: "Returns the x402-tools token price payload from GET /price. Paid calls use the caller-supplied paymentFetch.",
      schema: schema([]),
      invoke: async (args) => {
        const params = new URLSearchParams();
        if (args.symbol) params.set("symbol", String(args.symbol));
        if (args.chain) params.set("chain", String(args.chain));
        if (args.address) params.set("address", String(args.address));
        if (![...params.keys()].length) params.set("symbol", "ETH");
        return callPaidOrFree(`/price?${params.toString()}`);
      },
    },
    {
      name: "gas_snapshot",
      description: "Returns the x402-tools EVM gas snapshot from GET /gas. Optional chain defaults to base.",
      schema: schema([]),
      invoke: async (args) => {
        const chain = args.chain ? `?chain=${encodeURIComponent(String(args.chain))}` : "?chain=base";
        return callPaidOrFree(`/gas${chain}`);
      },
    },
    {
      name: "tx_lookup",
      description: "Returns the x402-tools transaction lookup from GET /tx for chain and hash.",
      schema: schema(["chain", "hash"]),
      invoke: async (args) => {
        const chain = encodeURIComponent(String(args.chain));
        const hash = encodeURIComponent(String(args.hash));
        return callPaidOrFree(`/tx?chain=${chain}&hash=${hash}`);
      },
    },
    {
      name: "list_x402_tools",
      description: "Lists the 15 paid x402-tools routes from the free GET /.well-known/x402 discovery document.",
      schema: schema([]),
      invoke: async () => callPaidOrFree("/.well-known/x402"),
    },
  ];

  return {
    name: "x402-tools-agentkit",
    affiliation: AFFILIATION_NOTICE,
    supportsNetwork() {
      return true;
    },
    getActions() {
      return actions;
    },
  };
}
