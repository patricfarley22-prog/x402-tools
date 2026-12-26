// Known self-test wallets are excluded from the primary outside funnel.
// Addresses are public config, normalized to lowercase. No private keys.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(ROOT, "config", "self-test-wallets.json");
const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export function normalizeWallet(value) {
  const raw = String(value || "").trim();
  if (!EVM_ADDRESS_RE.test(raw)) return null;
  return raw.toLowerCase();
}

export function parseSelfTestWalletList(value) {
  return String(value || "")
    .split(",")
    .map((part) => normalizeWallet(part))
    .filter(Boolean);
}

export function loadSelfTestWallets({
  configPath = CONFIG_PATH,
  envValue = process.env.SELF_TEST_WALLETS,
} = {}) {
  const wallets = new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const rows = Array.isArray(parsed) ? parsed : parsed?.wallets;
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const address = normalizeWallet(row);
        if (address) wallets.add(address);
      }
    }
  } catch {
    // Missing or invalid config leaves the env list as the only source.
  }
  for (const address of parseSelfTestWalletList(envValue)) wallets.add(address);
  return wallets;
}

export function isSelfTestWallet(address, wallets = loadSelfTestWallets()) {
  const normalized = normalizeWallet(address);
  return Boolean(normalized && wallets.has(normalized));
}
