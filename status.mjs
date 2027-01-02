// Free /status page data. No secrets, payer addresses, or IP addresses.

import { probeRpcHealth, snapshotRpcHealth } from "./onchain.mjs";
import { snapshotWatchEngine } from "./change-watch.mjs";
import { snapshotInsiderUsage } from "./insider.mjs";
import { snapshotRingMemory } from "./ring-memory.mjs";
import { insiderGuard } from "./insider-budget.mjs";
import { snapshotRpcUsage } from "./rpc-usage.mjs";
import { snapshotWatchScheduler } from "./watch-scheduler.mjs";
import { snapshotLatency24h } from "./stats.mjs";

export function formatUptime(uptimeSeconds) {
  const total = Math.max(0, Math.floor(Number(uptimeSeconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (days || hours) parts.push(`${hours}h`);
  if (days || hours || minutes) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(" ");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export async function buildStatusSnapshot({
  stats,
  version,
  now = Date.now(),
  probe = true,
  paymentReconciliation = null,
  trialGuard = null,
  batchGuard = null,
} = {}) {
  const options = { paymentReconciliation, trialGuard, batchGuard };
  const startedAtMs = stats?.startedAtMs || now;
  const uptimeSeconds = Math.max(0, Math.floor((now - startedAtMs) / 1000));
  let rpc = snapshotRpcHealth();
  if (probe) {
    try {
      rpc = await probeRpcHealth({ timeoutMs: 1500 });
    } catch {
      rpc = snapshotRpcHealth();
    }
  }
  const latency = snapshotLatency24h(stats, now);
  return {
    ok: true,
    version: version || null,
    uptimeSeconds,
    uptimeHuman: formatUptime(uptimeSeconds),
    startedAt: stats?.startedAt || new Date(startedAtMs).toISOString(),
    latency24h: {
      windowHours: 24,
      samples: latency.samples,
      p50Ms: latency.p50Ms,
      p95Ms: latency.p95Ms,
      byEndpoint: latency.byEndpoint,
    },
    uptime7d: {
      windowDays: 7,
      processUptimeSeconds: uptimeSeconds,
      note: "A free instance restart clears this process clock. Seven-day uptime across restarts is not stored.",
    },
    p95ByChain: Object.fromEntries(
      Object.entries(rpc || {}).map(([chain, row]) => [chain, row?.latencyMs ?? null])
    ),
    dataServerErrorRate: (() => {
      const rows = Object.values(rpc || {});
      if (!rows.length) return null;
      const bad = rows.filter((row) => row?.status && row.status !== "ok").length;
      return Math.round((bad / rows.length) * 10000) / 10000;
    })(),
    rpc,
    payment_reconciliation: options.paymentReconciliation || null,
    trial_guard: options.trialGuard || null,
    batch_guard: options.batchGuard || null,
    change_watch: snapshotWatchEngine(),
    insider_checks: snapshotInsiderUsage(),
    ring_memory: snapshotRingMemory(),
    insider_budget: insiderGuard.snapshot(),
    rpc_usage: snapshotRpcUsage(),
    launch_watch: snapshotWatchScheduler(),
    generatedAt: new Date(now).toISOString(),
    note: "In-memory latency and RPC health reset when the process restarts or a free-tier instance spins down.",
  };
}

export function renderStatusHtml(snapshot, { publicBaseUrl = "" } = {}) {
  const data = snapshot || {};
  const base = String(publicBaseUrl || "").replace(/\/$/, "");
  const rpcRows = Object.keys(data.rpc || {})
    .sort()
    .map((chain) => {
      const row = data.rpc[chain] || {};
      const rpcList = (row.rpcs || [])
        .map((item) => `${item.url} (${item.status}${item.lastResort ? ", last resort" : ""})`)
        .join(", ");
      return `<tr>
        <td>${escapeHtml(chain)}</td>
        <td>${escapeHtml(row.status || "unknown")}</td>
        <td>${row.latencyMs == null ? "—" : `${escapeHtml(row.latencyMs)} ms`}</td>
        <td><code>${escapeHtml(row.activeRpc || "—")}</code></td>
        <td><code>${escapeHtml(row.fallbackRpc || "—")}</code></td>
        <td>${escapeHtml(rpcList || "—")}</td>
      </tr>`;
    })
    .join("");
  const endpointRows = Object.keys(data.latency24h?.byEndpoint || {})
    .sort()
    .map((path) => {
      const row = data.latency24h.byEndpoint[path] || {};
      return `<tr>
        <td><code>${escapeHtml(path)}</code></td>
        <td>${escapeHtml(row.samples ?? 0)}</td>
        <td>${escapeHtml(row.p50Ms ?? 0)}</td>
        <td>${escapeHtml(row.p95Ms ?? 0)}</td>
      </tr>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>x402-tools status</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font: 16px/1.5 ui-sans-serif, system-ui, sans-serif; background: #0b1220; color: #e8eefc; }
    main { max-width: 920px; margin: 0 auto; padding: 32px 20px 64px; }
    a { color: #8ec5ff; }
    h1, h2 { line-height: 1.2; }
    .muted { color: #9db0d0; }
    .note { background: #16233a; border: 1px solid #2b4066; padding: 12px 14px; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0 24px; }
    th, td { border-bottom: 1px solid #24344f; text-align: left; padding: 8px 6px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  </style>
</head>
<body>
  <main>
    <p class="muted"><a href="/">Storefront</a> · <a href="/status.json">/status.json</a> · <a href="/health">/health</a> · <a href="/metrics">/metrics</a> · <a href="/terms">/terms</a></p>
    <h1>Service status</h1>
    <p>Developers can check this page before trusting the shop. Latency numbers come from this process over the last 24 hours.</p>
    <p class="note">${escapeHtml(data.note || "")}</p>
    <table>
      <tbody>
        <tr><th>Version</th><td><code>${escapeHtml(data.version || "")}</code></td></tr>
        <tr><th>Uptime</th><td>${escapeHtml(data.uptimeHuman || "")} (<code>${escapeHtml(data.uptimeSeconds ?? 0)}</code> seconds)</td></tr>
        <tr><th>7-day uptime</th><td>${escapeHtml(data.uptime7d?.note || "Not stored across restarts.")}</td></tr>
        <tr><th>Data-server error rate</th><td>${escapeHtml(data.dataServerErrorRate ?? "n/a")}</td></tr>
        <tr><th>Change watch</th><td>tokens ${escapeHtml(data.change_watch?.tokens_with_history ?? 0)}, data calls last hour ${escapeHtml(data.change_watch?.rpc_calls_last_hour ?? 0)} of ${escapeHtml(data.change_watch?.rpc_limit_per_hour ?? 0)}, mode ${escapeHtml(data.change_watch?.mode || "n/a")}</td></tr>
        <tr><th>Insider checks</th><td>checks ${escapeHtml(data.insider_checks?.checks ?? 0)}, data calls ${escapeHtml(data.insider_checks?.rpc_calls ?? 0)}, last check ${escapeHtml(data.insider_checks?.last_calls_per_check ?? "n/a")} calls, funding cache ${escapeHtml(data.insider_checks?.funding_cache_entries ?? 0)}, ring wallets ${escapeHtml(data.ring_memory?.wallets ?? 0)}</td></tr>
        <tr><th>RPC usage</th><td>process calls today ${escapeHtml(data.rpc_usage?.process_calls_today ?? 0)}, estimated CU this month ${escapeHtml(data.rpc_usage?.estimated_cu_month ?? 0)} of ${escapeHtml(data.rpc_usage?.monthly_cu_limit ?? 0)}, backoff ${escapeHtml(data.rpc_usage?.backoff ? "on" : "off")}</td></tr>
        <tr><th>Launch Watch</th><td>last run ${escapeHtml(data.launch_watch?.last_run_at || "not yet")}, sampled ${escapeHtml(data.launch_watch?.last_sampled ?? 0)}, CU ${escapeHtml(data.launch_watch?.last_cu ?? 0)}, source ${escapeHtml(data.launch_watch?.rpc_source || "n/a")}, backtest ${escapeHtml(data.launch_watch?.backtest_status || "n/a")}</td></tr>
        <tr><th>24h p50 latency</th><td>${escapeHtml(data.latency24h?.p50Ms ?? 0)} ms</td></tr>
        <tr><th>24h p95 latency</th><td>${escapeHtml(data.latency24h?.p95Ms ?? 0)} ms</td></tr>
        <tr><th>24h samples</th><td>${escapeHtml(data.latency24h?.samples ?? 0)}</td></tr>
        <tr><th>Generated</th><td><code>${escapeHtml(data.generatedAt || "")}</code></td></tr>
        <tr><th>Payment reconciliation</th><td><code>${escapeHtml(data.payment_reconciliation?.status || "unknown")}</code> on ${escapeHtml(data.payment_reconciliation?.date || "n/a")}: answers ${escapeHtml(data.payment_reconciliation?.answers_sent ?? "n/a")}, payments ${escapeHtml(data.payment_reconciliation?.payments_received ?? "n/a")}</td></tr>
        <tr><th>Batch checks</th><td>responses ${escapeHtml(data.batch_guard?.responses ?? 0)}, partial ${escapeHtml(data.batch_guard?.partial_responses ?? 0)}, cache hits ${escapeHtml(data.batch_guard?.cache_hits ?? 0)}, rate-limit errors ${escapeHtml(data.batch_guard?.rate_limit_errors ?? 0)}</td></tr>
      </tbody>
    </table>
    <h2>Per-endpoint latency, last 24h</h2>
    <table>
      <thead><tr><th>Endpoint</th><th>Samples</th><th>p50 ms</th><th>p95 ms</th></tr></thead>
      <tbody>
        ${endpointRows || `<tr><td colspan="4">No request samples yet.</td></tr>`}
      </tbody>
    </table>
    <h2>Per-chain RPC health</h2>
    <table>
      <thead><tr><th>Chain</th><th>Status</th><th>Latency</th><th>Active RPC</th><th>Fallback RPC</th><th>RPC list</th></tr></thead>
      <tbody>
        ${rpcRows || `<tr><td colspan="6">RPC health has not been probed yet.</td></tr>`}
      </tbody>
    </table>
    <p class="muted">JSON: <a href="${escapeHtml(base)}/status.json">${escapeHtml(base)}/status.json</a></p>
  </main>
</body>
</html>`;
}
