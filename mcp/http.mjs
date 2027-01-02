// Remote Streamable HTTP MCP handler (JSON-RPC 2.0) for POST /mcp and GET /mcp.

import { randomUUID } from "node:crypto";
import { PAID_ROUTES } from "../discovery.mjs";
import { TOOLS, TOOLS_BY_NAME, buildToolUrl, validateToolArgs } from "./catalog.mjs";
import { AFFILIATION_NOTICE } from "../affiliation.mjs";

const SERVER_INFO_NAME = "x402-tools";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SESSION_MAX = 2_000;
const REQUEST_TIMEOUT_MS = 20_000;

const FREE_REMOTE_TOOLS = [
  {
    name: "list_routes",
    description:
      "$0.00 FREE. No wallet required. Lists the 18 paid x402 routes with path, price, atomic USDC amount, and the unpaid HTTP URL that returns 402 payment terms.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "check_health",
    description:
      "$0.00 FREE. No wallet required. Returns local liveness JSON from GET /health: ok, uptimeSeconds, version, and paidRoutes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "pre_trade_trial",
    description:
      "$0.00 FREE trial. No wallet required. Calls GET /pre-trade?trial=true for chain and address. Limit 3 calls per client IP per UTC day. Returns verdict.rating LOW_RISK, ELEVATED_RISK, HIGH_RISK, or INSUFFICIENT_DATA plus remaining trial quota. After the quota is exhausted the HTTP route returns 402.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name",
          enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana", "robinhood", "ink"],
        },
        address: { type: "string", description: "Token contract or Solana mint address" },
      },
      required: ["chain", "address"],
      additionalProperties: false,
    },
  },
];

function negotiateProtocol(requested) {
  const version = String(requested || "");
  if (SUPPORTED_PROTOCOL_VERSIONS.includes(version)) return version;
  return "2024-11-05";
}

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function textResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

function paymentHeaders(req) {
  const headers = {};
  const paymentSignature = req.headers["payment-signature"] || req.headers["PAYMENT-SIGNATURE"];
  const xPayment = req.headers["x-payment"] || req.headers["X-PAYMENT"];
  if (paymentSignature) headers["PAYMENT-SIGNATURE"] = String(paymentSignature);
  if (xPayment) headers["X-PAYMENT"] = String(xPayment);
  if (!headers["PAYMENT-SIGNATURE"] && headers["X-PAYMENT"]) {
    const decoded = (() => {
      try {
        return JSON.parse(Buffer.from(String(headers["X-PAYMENT"]), "base64").toString("utf8"));
      } catch {
        return null;
      }
    })();
    if (decoded && Number(decoded.x402Version) === 2) {
      headers["PAYMENT-SIGNATURE"] = String(headers["X-PAYMENT"]);
    }
  }
  return headers;
}

function clientForwardHeaders(req) {
  const headers = { accept: "application/json" };
  const forwarded = req.headers["x-forwarded-for"] || req.ip || req.socket?.remoteAddress;
  if (forwarded) headers["x-forwarded-for"] = String(forwarded);
  if (req.headers["x-real-ip"]) headers["x-real-ip"] = String(req.headers["x-real-ip"]);
  return headers;
}

async function readJson(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function decodePaymentRequired(header) {
  if (!header) return null;
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    try {
      return JSON.parse(header);
    } catch {
      return { raw: header };
    }
  }
}

export function listRemoteMcpTools() {
  const catalog = TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  return [...FREE_REMOTE_TOOLS, ...catalog];
}

export function createRemoteMcp({ version, localBaseUrl, publicBaseUrl }) {
  const sessions = new Map();

  function rememberSession(id) {
    sessions.delete(id);
    sessions.set(id, Date.now());
    while (sessions.size > SESSION_MAX) {
      const oldest = sessions.keys().next().value;
      if (oldest === undefined) break;
      sessions.delete(oldest);
    }
  }

  async function localGet(path, req, extraHeaders = {}) {
    const url = new URL(path, `${localBaseUrl.replace(/\/$/, "")}/`);
    const res = await fetch(url, {
      method: "GET",
      headers: { ...clientForwardHeaders(req), ...extraHeaders },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await readJson(res);
    return { res, body, url: url.toString() };
  }

  async function callRemoteTool(name, args, req) {
    if (name === "list_routes") {
      return textResult({
        ok: true,
        walletRequired: false,
        paidRoutes: PAID_ROUTES.map((route) => ({
          path: route.path,
          price: route.price,
          atomic: route.atomic,
          url: `${publicBaseUrl}${route.path}`,
          unpaid: "HTTP 402 Payment Required with payment-required header",
        })),
        trial: `${publicBaseUrl}/pre-trade?trial=true`,
        discovery: `${publicBaseUrl}/.well-known/x402`,
        mcp: `${publicBaseUrl}/mcp`,
      });
    }

    if (name === "check_health") {
      const { res, body } = await localGet("/health", req);
      return textResult({ ok: res.ok, status: res.status, health: body }, !res.ok);
    }

    if (name === "pre_trade_trial") {
      const chain = String(args.chain || "").trim();
      const address = String(args.address || "").trim();
      if (!chain || !address) {
        return textResult({ ok: false, error: 'pre_trade_trial requires "chain" and "address"' }, true);
      }
      const path = `/pre-trade?trial=true&chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}`;
      const { res, body } = await localGet(path, req);
      if (res.status === 402) {
        return textResult({
          ok: false,
          status: 402,
          trialExhausted: body?.trialExhausted === true,
          trial: body?.trial || null,
          paymentRequired: decodePaymentRequired(res.headers.get("payment-required")) || body,
          paidUrl: `${publicBaseUrl}/pre-trade?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}`,
          price: "$0.01",
          atomicUsdc: "10000",
        });
      }
      return textResult({ ok: res.ok, status: res.status, trial: body?.trial || null, result: body }, !res.ok);
    }

    const tool = TOOLS_BY_NAME.get(name);
    if (!tool) return textResult({ ok: false, error: `Unknown tool: ${name}` }, true);

    const invalid = validateToolArgs(tool, args);
    if (invalid) return textResult({ ok: false, error: invalid, tool: tool.name }, true);

    const localUrl = buildToolUrl(tool, args, localBaseUrl);
    const publicUrl = buildToolUrl(tool, args, publicBaseUrl);
    const headers = { ...clientForwardHeaders(req), ...paymentHeaders(req) };
    const res = await fetch(localUrl, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await readJson(res);

    if (!tool.paid) {
      return textResult(
        { ok: res.ok, tool: tool.name, endpoint: publicUrl, price: "$0.00 FREE", walletRequired: false, result: body },
        !res.ok
      );
    }

    if (res.status === 402) {
      return textResult({
        ok: false,
        status: "payment_required",
        tool: tool.name,
        endpoint: publicUrl,
        method: "GET",
        price: tool.price,
        atomicUsdc: tool.atomic,
        paymentRequired: decodePaymentRequired(res.headers.get("payment-required")) || body,
        hint: "Retry tools/call with the X-PAYMENT or PAYMENT-SIGNATURE header from a settled x402 payment, or pay GET " + publicUrl,
      });
    }

    return textResult(
      { ok: res.ok, paid: res.ok, tool: tool.name, endpoint: publicUrl, price: tool.price, result: body },
      !res.ok
    );
  }

  async function handleRpc(message, req) {
    if (!message || message.jsonrpc !== "2.0") {
      return { status: 400, body: jsonRpcError(message?.id ?? null, -32600, "Invalid Request") };
    }

    if (!message.method) {
      return { status: 202, body: null };
    }

    if (message.id === undefined || message.id === null) {
      return { status: 202, body: null };
    }

    const { id, method, params } = message;

    if (method === "initialize") {
      const sessionId = randomUUID();
      rememberSession(sessionId);
      return {
        status: 200,
        sessionId,
        body: jsonRpcResult(id, {
          protocolVersion: negotiateProtocol(params?.protocolVersion),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_INFO_NAME, version },
          instructions:
            `Remote MCP for x402-tools. Free tools: list_routes, check_health, pre_trade_trial. Paid catalog tools return x402 payment terms and the route URL unless X-PAYMENT or PAYMENT-SIGNATURE is forwarded. Terms: /terms. ${AFFILIATION_NOTICE}`,
        }),
      };
    }

    if (method === "ping") {
      return { status: 200, body: jsonRpcResult(id, {}) };
    }

    if (method === "tools/list") {
      return { status: 200, body: jsonRpcResult(id, { tools: listRemoteMcpTools() }) };
    }

    if (method === "tools/call") {
      const name = params?.name;
      const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
      try {
        const result = await callRemoteTool(name, args, req);
        return { status: 200, body: jsonRpcResult(id, result) };
      } catch (err) {
        return {
          status: 200,
          body: jsonRpcResult(id, textResult({ ok: false, error: String(err && err.message ? err.message : err) }, true)),
        };
      }
    }

    return { status: 200, body: jsonRpcError(id, -32601, `Method not found: ${method}`) };
  }

  function applyCors(res) {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Headers", "Content-Type, Accept, MCP-Session-Id, MCP-Protocol-Version, PAYMENT-SIGNATURE, X-PAYMENT, X-Trial");
    res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.set("Access-Control-Expose-Headers", "MCP-Session-Id");
  }

  async function handlePost(req, res) {
    applyCors(res);
    const payload = req.body;
    if (Array.isArray(payload)) {
      res.status(400).json(jsonRpcError(null, -32600, "Batch requests are not supported"));
      return;
    }
    const outcome = await handleRpc(payload, req);
    if (outcome.sessionId) res.set("MCP-Session-Id", outcome.sessionId);
    if (outcome.status === 202) {
      res.status(202).end();
      return;
    }
    const accept = String(req.headers.accept || "");
    if (accept.includes("text/event-stream") && !accept.includes("application/json")) {
      res.status(outcome.status);
      res.set("Content-Type", "text/event-stream");
      res.set("Cache-Control", "no-store");
      res.write(`event: message\ndata: ${JSON.stringify(outcome.body)}\n\n`);
      res.end();
      return;
    }
    res.status(outcome.status).json(outcome.body);
  }

  function handleGet(req, res) {
    applyCors(res);
    const accept = String(req.headers.accept || "");
    if (accept.includes("text/event-stream")) {
      res.status(200);
      res.set("Content-Type", "text/event-stream");
      res.set("Cache-Control", "no-store");
      res.write(`event: endpoint\ndata: ${JSON.stringify({ mcp: `${publicBaseUrl}/mcp` })}\n\n`);
      res.end();
      return;
    }
    res.json({
      name: SERVER_INFO_NAME,
      version,
      transport: "streamable-http",
      protocol: "mcp-jsonrpc-2.0",
      endpoint: `${publicBaseUrl}/mcp`,
      methods: ["initialize", "notifications/initialized", "tools/list", "tools/call", "ping"],
      freeTools: FREE_REMOTE_TOOLS.map((tool) => tool.name),
      tools: listRemoteMcpTools().map((tool) => tool.name),
      affiliation: AFFILIATION_NOTICE,
    });
  }

  function handleOptions(_req, res) {
    applyCors(res);
    res.status(204).end();
  }

  return { handlePost, handleGet, handleOptions, sessions };
}
