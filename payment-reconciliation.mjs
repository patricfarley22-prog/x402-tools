// Daily paid-answer vs on-chain USDC payment reconciliation.
// Counts answers actually sent. Payment counts come from Base USDC Transfer
// rows into payTo. No payer addresses or secrets are stored in the snapshot.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { funnelCoverage, loadFunnelSnapshot, PAY_TO } from "./funnel-onchain.mjs";
import { isPaidPath } from "./payment-compat.mjs";
import { settlementHeaderPresent } from "./payment-guard.mjs";
import { wantsTrial } from "./trial.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const RECONCILIATION_SNAPSHOT_PATH = path.join(ROOT, "data", "payment-reconciliation.json");

function utcDayStamp(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function emptyDay() {
  return { answers_sent: 0, by_route: {} };
}

export function createAnswerLedger({ snapshotPath = RECONCILIATION_SNAPSHOT_PATH } = {}) {
  const days = new Map();
  let coveredFrom = null;

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
      coveredFrom = parsed?.coveredFrom || parsed?.updatedAt || null;
      const rows = parsed?.days && typeof parsed.days === "object" ? parsed.days : {};
      for (const [day, row] of Object.entries(rows)) {
        days.set(day, {
          answers_sent: Number(row?.answers_sent) || 0,
          by_route: row?.by_route && typeof row.by_route === "object" ? { ...row.by_route } : {},
        });
      }
    } catch {
      // First boot has no snapshot yet.
    }
  }

  function persist() {
    const payload = {
      updatedAt: new Date().toISOString(),
      coveredFrom: coveredFrom || new Date().toISOString(),
      payTo: PAY_TO,
      days: Object.fromEntries([...days.entries()].sort(([a], [b]) => a.localeCompare(b))),
    };
    fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
    fs.writeFileSync(snapshotPath, JSON.stringify(payload, null, 2) + "\n");
  }

  function recordAnswer(route, now = Date.now()) {
    const day = utcDayStamp(now);
    if (!coveredFrom) coveredFrom = new Date(now).toISOString();
    const row = days.get(day) || emptyDay();
    row.answers_sent += 1;
    row.by_route[route] = (row.by_route[route] || 0) + 1;
    days.set(day, row);
    try {
      persist();
    } catch {
      // Snapshot write failure must not block the paid response.
    }
  }

  function snapshotDay(day) {
    return days.get(day) || emptyDay();
  }

  load();
  return { recordAnswer, snapshotDay, persist, coveredFrom: () => coveredFrom, days };
}

export function countPaymentsForDay(day, transfers = []) {
  return (Array.isArray(transfers) ? transfers : []).filter((row) => {
    const stamp = row?.day || String(row?.at || "").slice(0, 10);
    return stamp === day;
  }).length;
}

export function reconcileDay({
  day,
  answersSent = 0,
  paymentsReceived = 0,
  coveredFrom = null,
  coverage = null,
} = {}) {
  const answers = Number(answersSent) || 0;
  const payments = Number(paymentsReceived) || 0;
  const complete = coverage?.complete === true;
  let status = "ok";
  if (answers > payments) status = "alert";
  else if (!complete) status = "incomplete";
  return {
    date: day,
    answers_sent: answers,
    payments_received: payments,
    status,
    coveredFrom,
    coverage: coverage || { scanned_to_block: null, latest_block: null, complete: false },
    note:
      status === "alert"
        ? "Paid answers sent exceeded USDC Transfer events into payTo for this UTC day."
        : status === "incomplete"
          ? "Payment log coverage is incomplete, so this day is not marked ok."
          : "Paid answers sent did not exceed USDC Transfer events into payTo for this UTC day.",
  };
}

export function buildReconciliationSnapshot({
  ledger,
  transfers,
  now = Date.now(),
} = {}) {
  const day = utcDayStamp(now);
  const answers = ledger?.snapshotDay(day) || emptyDay();
  const snapshot = loadFunnelSnapshot();
  const rows = transfers || snapshot?.transfers || [];
  return reconcileDay({
    day,
    answersSent: answers.answers_sent,
    paymentsReceived: countPaymentsForDay(day, rows),
    coveredFrom: ledger?.coveredFrom?.() || null,
    coverage: funnelCoverage(snapshot),
  });
}

export function paidAnswerCounterMiddleware(ledger) {
  return function countPaidAnswer(req, res, next) {
    if (req.method !== "GET" || !isPaidPath(req.path)) {
      next();
      return;
    }
    res.on("finish", () => {
      if (res.statusCode !== 200) return;
      if (req.path === "/pre-trade" && wantsTrial(req) && !settlementHeaderPresent(res)) return;
      if (!settlementHeaderPresent(res) && !req.x402V1Settled) return;
      ledger.recordAnswer(req.path);
    });
    next();
  };
}
