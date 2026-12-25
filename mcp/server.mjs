#!/usr/bin/env node
// Lightweight stdio MCP server for Patric's x402 Tools.
// Speaks newline-delimited JSON-RPC 2.0. Logs go to stderr only.

import fs from "node:fs";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { listMcpTools } from "./catalog.mjs";
import { callTool } from "./client.mjs";

const SERVER_INFO = { name: "x402-tools", version: "1.2.0" };
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

function negotiateProtocol(requested) {
  const version = String(requested || "");
  if (SUPPORTED_PROTOCOL_VERSIONS.includes(version)) return version;
  return "2024-11-05";
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function rpcResult(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function rpcError(id, code, message) {
  send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

async function handleRequest(message) {
  const { id, method, params } = message;

  if (method === "initialize") {
    rpcResult(id, {
      protocolVersion: negotiateProtocol(params?.protocolVersion),
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
      instructions:
        "x402_preview ($0.00 FREE, no wallet required) returns a live preview plus available endpoints and USDC prices. Paid tools return HTTP 402 payment requirements unless X402_BUYER_PRIVATE_KEY or BUYER_PRIVATE_KEY is set. x402_pre_trade ($0.01) returns price, liquidity, safety, gas, and screenSummary. x402_tx ($0.005) returns transaction status and Transfer logs. x402_safety ($0.02) returns a token safety screen. x402_deep_audit ($0.05) returns a composite verdict.",
    });
    return;
  }

  if (method === "ping") {
    rpcResult(id, {});
    return;
  }

  if (method === "tools/list") {
    rpcResult(id, { tools: listMcpTools() });
    return;
  }

  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    const result = await callTool(name, args);
    rpcResult(id, result);
    return;
  }

  rpcError(id, -32601, `Method not found: ${method}`);
}

async function handleMessage(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    rpcError(null, -32700, "Parse error");
    return;
  }

  if (Array.isArray(message)) {
    for (const item of message) await handleMessage(JSON.stringify(item));
    return;
  }

  if (!message || message.jsonrpc !== "2.0") {
    rpcError(message?.id ?? null, -32600, "Invalid Request");
    return;
  }

  if (!message.method) {
    return;
  }

  if (message.id === undefined || message.id === null) {
    return;
  }

  try {
    await handleRequest(message);
  } catch (err) {
    rpcError(message.id, -32603, String(err && err.message ? err.message : err));
  }
}

export function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let queue = Promise.resolve();
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    queue = queue.then(() => handleMessage(trimmed)).catch((err) => {
      process.stderr.write(`x402-tools MCP error: ${err && err.message ? err.message : err}\n`);
    });
  });
  rl.on("close", () => {
    queue.finally(() => process.exit(0));
  });
}

export function isExecutedDirectly(metaUrl = import.meta.url, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const candidates = [argv1];
  try {
    candidates.push(fs.realpathSync(argv1));
  } catch {
    // Keep the original argv path when the file cannot be resolved.
  }
  return candidates.some((candidate) => metaUrl === pathToFileURL(candidate).href);
}

if (isExecutedDirectly()) {
  startStdioServer();
}
