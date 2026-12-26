// On-chain transaction lookup from public JSON-RPC.

import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import {
  PRETRADE_CHAINS,
  isEvmTxHash,
  isSolanaSignature,
  lookupEvmTransaction,
  lookupSolanaTransaction,
  normalizeTradeChain,
} from "./onchain.mjs";

export async function txCheck(query) {
  const chainRaw = String(query.chain || "").trim();
  const hashRaw = String(query.hash || "").trim();
  const chain = normalizeTradeChain(chainRaw);

  if (!chainRaw || !hashRaw) {
    return { status: 400, body: { error: "chain and hash are required", supportedChains: PRETRADE_CHAINS } };
  }
  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: PRETRADE_CHAINS } };
  }
  if (chain === "solana") {
    if (!isSolanaSignature(hashRaw)) {
      return { status: 400, body: { error: "hash must be a Solana transaction signature" } };
    }
  } else if (!isEvmTxHash(hashRaw)) {
    return { status: 400, body: { error: "hash must be a 0x transaction hash" } };
  }

  const hash = chain === "solana" ? hashRaw : hashRaw.toLowerCase();
  try {
    const body = await cachedCompute(
      `tx:${chain}:${hash}`,
      async () => {
        let result;
        try {
          result = chain === "solana" ? await lookupSolanaTransaction(hash) : await lookupEvmTransaction(chain, hash);
        } catch {
          result = chain === "solana" ? await lookupSolanaTransaction(hash) : await lookupEvmTransaction(chain, hash);
        }
        return {
          tool: "Transaction lookup",
          ...result,
          checkedAt: new Date().toISOString(),
          note: "On-chain transaction data only, not financial advice.",
        };
      },
      { ttlMs: CACHE_TTLS.tx }
    );
    return { status: 200, body };
  } catch (err) {
    return {
      status: 200,
      body: {
        tool: "Transaction lookup",
        chain,
        hash,
        found: false,
        status: "not_checked",
        error: String(err?.message || err || "RPC unavailable"),
        not_checked: ["transaction"],
        checkedAt: new Date().toISOString(),
        note: "On-chain transaction data only, not financial advice.",
      },
    };
  }
}
