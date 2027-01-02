// Historical token readings for the clean backtest.
// Uses the configured chain RPC, including archive state when the endpoint serves it.
// Never logs RPC URLs.

import { encodeAbiParameters, keccak256, toBytes } from "viem";
import { classifyOutcome } from "./metrics.mjs";
import { EVM_CHAINS, evmRpc, findTokenPoolDiscovery, readV4Pool } from "./onchain.mjs";
import { PONS } from "./launchpads.mjs";

const GET_LAUNCHED_TOKEN = "0x3cf28b5a";
const CURVE_SELECTOR = selector("curve()");
const GRADUATED = selector("graduated()");
const GET_RESERVES = selector("getReserves()");
const IS_NATIVE = selector("isNativeQuote()");
const READY_TO_GRADUATE = selector("readyToGraduate()");
const SELL = selector("sell(uint256,uint256,address)");
const SIM_CALLER = "0x000000000000000000000000000000000000a11c";
// OpenZeppelin ERC-20 v5 ERC-7201 storage location.
const ERC20_STORAGE = "0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00";

function selector(signature) {
  return keccak256(toBytes(signature)).slice(0, 10);
}

function word(raw, index) {
  const hex = String(raw || "").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (!slice) return 0n;
  return BigInt("0x" + slice);
}

function addressWord(raw, index = 0) {
  const hex = String(raw || "").replace(/^0x/, "");
  const slice = hex.slice(index * 64 + 24, index * 64 + 64);
  return slice ? `0x${slice}`.toLowerCase() : null;
}

function blockTag(blockNumber) {
  return "0x" + Number(blockNumber).toString(16);
}

async function callAt(chain, to, data, blockNumber) {
  return evmRpc(chain, "eth_call", [{ to, data }, blockTag(blockNumber)], { ttlMs: 1, timeoutMs: 8000 });
}

export async function blockAtOrAfter(chain, targetTs, latest) {
  let lo = 1;
  let hi = latest;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const block = await evmRpc(chain, "eth_getBlockByNumber", [blockTag(mid), false], { ttlMs: 1, timeoutMs: 8000 });
    const ts = Number(BigInt(block?.timestamp || "0x0"));
    if (!ts) return null;
    if (ts < targetTs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

async function ethUsdAt(blockNumber) {
  // Chainlink ETH/USD on Base. Archive read when the endpoint serves it.
  const feed = "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70";
  try {
    const raw = await evmRpc("base", "eth_call", [{ to: feed, data: "0xfeaf968c" }, blockTag(blockNumber)], {
      ttlMs: 1,
      timeoutMs: 8000,
    });
    const answer = word(raw, 1);
    if (answer > 0n) return Number(answer) / 1e8;
  } catch {
    // Fall through to the latest reading.
  }
  try {
    const raw = await evmRpc("base", "eth_call", [{ to: feed, data: "0xfeaf968c" }, "latest"], {
      ttlMs: 60_000,
      timeoutMs: 8000,
    });
    const answer = word(raw, 1);
    if (answer > 0n) return Number(answer) / 1e8;
  } catch {
    return null;
  }
  return null;
}

async function readCurve(chain, token, blockNumber) {
  const factories = [PONS.v2Factory, ...(PONS.v2LegacyFactories || [])];
  for (const factory of factories) {
    try {
      const raw = await callAt(chain, factory, GET_LAUNCHED_TOKEN + token.slice(2).padStart(64, "0"), blockNumber);
      if (word(raw, 14) !== 1n) continue;
      const curve = addressWord(raw, 1);
      if (curve && curve !== "0x0000000000000000000000000000000000000000") return curve;
    } catch {
      // Try the next factory.
    }
  }
  try {
    const raw = await callAt(chain, token, CURVE_SELECTOR, blockNumber);
    return addressWord(raw, 0);
  } catch {
    return null;
  }
}

async function curveState(chain, token, blockNumber, ethUsd) {
  const curve = await readCurve(chain, token, blockNumber);
  if (!curve) return null;
  let graduated = false;
  try {
    graduated = word(await callAt(chain, curve, GRADUATED, blockNumber), 0) === 1n;
  } catch {
    graduated = false;
  }
  if (graduated) return { curve, graduated: true };
  let quote = 0n;
  let tokens = 0n;
  try {
    const reserves = await callAt(chain, curve, GET_RESERVES, blockNumber);
    quote = word(reserves, 0);
    tokens = word(reserves, 1);
  } catch {
    return { curve, graduated: false };
  }
  let native = true;
  try {
    native = word(await callAt(chain, curve, IS_NATIVE, blockNumber), 0) === 1n;
  } catch {
    native = true;
  }
  const quoteUnits = Number(quote) / (native ? 1e18 : 1e6);
  const tokenUnits = Number(tokens) / 1e18;
  const quoteUsd = native ? ethUsd : 1;
  const price = tokenUnits > 0 && quoteUsd != null ? (quoteUnits / tokenUnits) * quoteUsd : null;
  const liquidity = quoteUsd != null ? quoteUnits * quoteUsd * 2 : null;
  // A sell call from an unfunded wallet reverts even when selling works.
  // Empty reserves are the only sell reading this archive path can prove.
  let canSell = null;
  if (quote === 0n || tokens === 0n) canSell = false;
  else {
    let ready = false;
    try {
      ready = word(await callAt(chain, curve, READY_TO_GRADUATE, blockNumber), 0) === 1n;
    } catch {
      ready = false;
    }
    if (ready) canSell = false;
    else canSell = await simulateCurveSell(chain, token, curve, blockNumber);
  }
  return {
    curve,
    graduated: false,
    price_usd: price,
    liquidity_usd: liquidity,
    can_sell: canSell,
    quote_reserve: quote.toString(),
  };
}

function erc20BalanceSlot(holder) {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }],
      [holder, ERC20_STORAGE]
    )
  );
}

function erc20AllowanceSlot(owner, spender) {
  const ownerSlot = keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }],
      [owner, BigInt(ERC20_STORAGE) + 1n]
    )
  );
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }],
      [spender, ownerSlot]
    )
  );
}

async function simulateCurveSell(chain, token, curve, blockNumber) {
  const amount = 10n ** 18n;
  const data =
    SELL +
    amount.toString(16).padStart(64, "0") +
    "0".padStart(64, "0") +
    SIM_CALLER.slice(2).padStart(64, "0");
  const max = "0x" + "f".repeat(64);
  try {
    await evmRpc(
      chain,
      "eth_call",
      [
        { to: curve, from: SIM_CALLER, data },
        blockTag(blockNumber),
        {
          [token]: {
            stateDiff: {
              [erc20BalanceSlot(SIM_CALLER)]: max,
              [erc20AllowanceSlot(SIM_CALLER, curve)]: max,
            },
          },
        },
      ],
      { ttlMs: 1, timeoutMs: 8000 }
    );
    return true;
  } catch (err) {
    const message = String(err?.message || err).toLowerCase();
    if (message.includes("revert") || message.includes("execution")) return false;
    return null;
  }
}

async function poolState(chain, token, blockNumber, ethUsd) {
  let discovery;
  try {
    discovery = await findTokenPoolDiscovery(chain, token);
  } catch {
    return null;
  }
  const pool = (discovery?.pools || [])[0];
  if (!pool) return null;
  if (pool.kind === "v4" && pool.poolId) {
    const historical = await readV4PoolAt(chain, pool, blockNumber);
    if (!historical) return null;
    const priced = priceFromSqrt(historical, token, ethUsd);
    return priced;
  }
  return {
    price_usd: pool.priceUsd ?? null,
    liquidity_usd: pool.liquidityUsd ?? null,
    can_sell: null,
    note: "Pool discovery reads the latest pool. Historical pool state was not available for this pool type.",
  };
}

async function readV4PoolAt(chain, pool, blockNumber) {
  const cfg = EVM_CHAINS[chain];
  const view = cfg?.v4?.stateView;
  if (!view || !pool.poolId) return null;
  const idArg = String(pool.poolId).replace(/^0x/, "").padStart(64, "0");
  try {
    const slot0 = await callAt(chain, view, "0xc815641c" + idArg, blockNumber);
    const liquidity = await callAt(chain, view, "0xfa6793d5" + idArg, blockNumber);
    const sqrtPriceX96 = word(slot0, 0);
    if (!sqrtPriceX96) return null;
    return {
      ...pool,
      sqrtPriceX96,
      liquidity: word(liquidity, 0),
    };
  } catch {
    return null;
  }
}

function priceFromSqrt(pool, token, ethUsd) {
  const sqrt = Number(pool.sqrtPriceX96) / 2 ** 96;
  if (!(sqrt > 0)) return null;
  const token0 = String(pool.token0 || "").toLowerCase();
  const token1 = String(pool.token1 || "").toLowerCase();
  const tokenIs0 = token0 === token;
  const price1Per0 = sqrt * sqrt;
  const tokenPriceInQuote = tokenIs0 ? price1Per0 : price1Per0 > 0 ? 1 / price1Per0 : null;
  const quote = tokenIs0 ? token1 : token0;
  const wrapped = String(EVM_CHAINS.robinhood?.wrapped || "").toLowerCase();
  const usdg = String(EVM_CHAINS.robinhood?.usdc || "").toLowerCase();
  let quoteUsd = null;
  if (quote === wrapped || quote === "0x0000000000000000000000000000000000000000") quoteUsd = ethUsd;
  else if (quote === usdg) quoteUsd = 1;
  const price = tokenPriceInQuote != null && quoteUsd != null ? tokenPriceInQuote * quoteUsd : null;
  let liquidity = null;
  if (pool.liquidity > 0n && quoteUsd != null) {
    const quoteReserve = tokenIs0 ? Number(pool.liquidity) * sqrt : Number(pool.liquidity) / sqrt;
    liquidity = (quoteReserve / 1e18) * quoteUsd * 2;
  }
  return {
    price_usd: price,
    liquidity_usd: liquidity,
    can_sell: pool.liquidity === 0n ? false : null,
  };
}

export async function readArchiveState(chain, token, blockNumber) {
  const ethUsd = await ethUsdAt(blockNumber);
  const curve = await curveState(chain, token, blockNumber, ethUsd);
  if (curve && curve.graduated === false && (curve.price_usd != null || curve.liquidity_usd != null)) {
    return { ...curve, eth_usd: ethUsd, source: "pons_curve" };
  }
  const pool = await poolState(chain, token, blockNumber, ethUsd);
  if (pool && (pool.price_usd != null || pool.liquidity_usd != null)) {
    return { ...pool, eth_usd: ethUsd, source: "pool", curve: curve?.curve || null, graduated: curve?.graduated ?? null };
  }
  return {
    price_usd: null,
    liquidity_usd: null,
    can_sell: curve?.can_sell ?? null,
    eth_usd: ethUsd,
    source: curve ? "pons_curve" : "none",
    graduated: curve?.graduated ?? null,
  };
}

export function gradeWindow(baseline, later) {
  return classifyOutcome({
    baseline_price_usd: baseline?.price_usd ?? null,
    baseline_liquidity_usd: baseline?.liquidity_usd ?? null,
    current_price_usd: later?.price_usd ?? null,
    current_liquidity_usd: later?.liquidity_usd ?? null,
    current_can_sell: typeof later?.can_sell === "boolean" ? later.can_sell : null,
    current_sell_tax: null,
  });
}
