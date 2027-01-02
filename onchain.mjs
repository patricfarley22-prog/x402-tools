// Public JSON-RPC + on-chain contract reads. No third-party market or safety APIs.

import { AsyncLocalStorage } from "node:async_hooks";
import { encodeAbiParameters, keccak256 } from "viem";
import { CACHE_TTLS, cachedCompute, cachedJson } from "./cache.mjs";
import { knownStableQuotes } from "./known-tokens.mjs";
import { trialAbuseGuard } from "./rpc-budget.mjs";
import { chargeBatchRpcIfNetwork } from "./batch-budget.mjs";
import { noteRpcCall } from "./rpc-usage.mjs";

const rpcPolicy = new AsyncLocalStorage();
const rpcBackoffUntil = new Map();

export const RPC_TIMEOUT_MS = 4_000;
export const RPC_HEDGE_MS = 450;
export const SOLANA_RPC_TIMEOUT_MS = 4_000;

export const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
export const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const EVM_TX_HASH_RE = /^0x[a-fA-F0-9]{64}$/;
export const SOLANA_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const PRETRADE_CHAINS = ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana", "robinhood", "ink"];
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const DEAD_ADDRESSES = new Set([
  ZERO_ADDRESS,
  "0x000000000000000000000000000000000000dead",
]);

const EIP1967_IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const EIP1967_ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
const PAIR_CREATED_TOPIC = "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9";
const POOL_CREATED_TOPIC = "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118";
const SWAP_V2_TOPIC = "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822";
const SWAP_V3_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

const SELECTORS = {
  latestRoundData: "0xfeaf968c",
  decimals: "0x313ce567",
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  totalSupply: "0x18160ddd",
  owner: "0x8da5cb5b",
  getOwner: "0x893d20e8",
  getPair: "0xe6a43905",
  getPool: "0x1698ee82",
  getPoolStable: "0x79bc57d5",
  getReserves: "0x0902f1ac",
  slot0: "0x3850c7bd",
  liquidity: "0x1a686502",
  token0: "0x0dfe1681",
  token1: "0xd21220a7",
  fee: "0xddca3f43",
  balanceOf: "0x70a08231",
};

export const V3_FEE_TIERS = [100, 500, 3000, 10000];
const ZEPPELINOS_IMPLEMENTATION_SLOT = "0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3";

const BYTECODE_SELECTORS = {
  mint: ["40c10f19", "a0712d68", "4e6ec247"],
  pause: ["8456cb59", "02329a29"],
  blacklist: ["f9f92be4", "0ecb93c0", "e4997dc5", "fe575a87", "e47d6060"],
  setFee: ["69fe0e2d", "8cd09d50", "0614117a", "c0246668", "dc1052e2"],
};

function envRpc(name, fallback) {
  const value = String(process.env[name] || "").trim();
  return value || fallback;
}

function envRpcFallbacks(name, defaults) {
  const value = String(process.env[name] || "").trim();
  if (!value) return defaults;
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

export function redactRpcUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const parts = parsed.pathname.split("/").filter(Boolean);
    const keyed =
      Boolean(parsed.username || parsed.password || parsed.search) ||
      parts.some((part) => part.length >= 16 && part !== "v2");
    if (!keyed) return `${parsed.protocol}//${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
    return `${parsed.protocol}//${parsed.host}/[redacted]`;
  } catch {
    return "[redacted]";
  }
}

export const EVM_CHAINS = {
  base: {
    id: 8453,
    rpc: envRpc("BASE_RPC_URL", "https://mainnet.base.org"),
    rpcFallbacks: envRpcFallbacks("BASE_RPC_FALLBACKS", [
      "https://mainnet.base.org",
      "https://base.drpc.org",
      "https://base-rpc.publicnode.com",
      "https://base.publicnode.com",
      "https://1rpc.io/base",
    ]),
    rpcLastResort: ["https://1rpc.io/base"],
    nativeSymbol: "ETH",
    nativeFeed: "ETH",
    wrapped: "0x4200000000000000000000000000000000000006",
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    factories: [
      { dex: "uniswap-v2", kind: "v2", address: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6" },
      { dex: "uniswap-v3", kind: "v3", address: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD" },
      { dex: "aerodrome", kind: "aero", address: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da" },
    ],
  },
  ethereum: {
    id: 1,
    rpc: envRpc("ETH_RPC_URL", "https://eth.drpc.org"),
    rpcFallbacks: envRpcFallbacks("ETH_RPC_FALLBACKS", [
      "https://eth.drpc.org",
      "https://rpc.flashbots.net",
      "https://1rpc.io/eth",
    ]),
    rpcLastResort: ["https://1rpc.io/eth"],
    nativeSymbol: "ETH",
    nativeFeed: "ETH",
    wrapped: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    factories: [
      { dex: "uniswap-v2", kind: "v2", address: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f" },
      { dex: "uniswap-v3", kind: "v3", address: "0x1F98431c8aD98523631AE4a59f267346ea31F984" },
    ],
  },
  bsc: {
    id: 56,
    rpc: envRpc("BSC_RPC_URL", "https://bsc-dataseed.bnbchain.org"),
    rpcFallbacks: envRpcFallbacks("BSC_RPC_FALLBACKS", [
      "https://bsc-dataseed.bnbchain.org",
      "https://bsc.drpc.org",
      "https://1rpc.io/bnb",
    ]),
    rpcLastResort: ["https://1rpc.io/bnb"],
    nativeSymbol: "BNB",
    nativeFeed: "BNB",
    wrapped: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    usdc: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    factories: [
      { dex: "pancakeswap-v2", kind: "v2", address: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73" },
      { dex: "pancakeswap-v3", kind: "v3", address: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865" },
    ],
  },
  arbitrum: {
    id: 42161,
    rpc: envRpc("ARBITRUM_RPC_URL", "https://arb1.arbitrum.io/rpc"),
    rpcFallbacks: envRpcFallbacks("ARBITRUM_RPC_FALLBACKS", [
      "https://arb1.arbitrum.io/rpc",
      "https://arbitrum.drpc.org",
      "https://1rpc.io/arb",
    ]),
    rpcLastResort: ["https://1rpc.io/arb"],
    nativeSymbol: "ETH",
    nativeFeed: "ETH",
    wrapped: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    factories: [
      { dex: "uniswap-v3", kind: "v3", address: "0x1F98431c8aD98523631AE4a59f267346ea31F984" },
    ],
  },
  polygon: {
    id: 137,
    rpc: envRpc("POLYGON_RPC_URL", "https://polygon.drpc.org"),
    rpcFallbacks: envRpcFallbacks("POLYGON_RPC_FALLBACKS", [
      "https://polygon.drpc.org",
      "https://tenderly.rpc.polygon.community",
      "https://1rpc.io/matic",
    ]),
    rpcLastResort: ["https://1rpc.io/matic"],
    nativeSymbol: "POL",
    nativeFeed: "MATIC",
    wrapped: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
    usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    factories: [
      { dex: "uniswap-v3", kind: "v3", address: "0x1F98431c8aD98523631AE4a59f267346ea31F984" },
    ],
  },
  robinhood: {
    id: 4663,
    name: "robinhood",
    rpc: envRpc("ROBINHOOD_RPC_URL", "https://rpc.mainnet.chain.robinhood.com"),
    rpcFallbacks: envRpcFallbacks("ROBINHOOD_RPC_FALLBACKS", [
      "https://rpc.mainnet.chain.robinhood.com",
      "https://robinhood.drpc.org",
    ]),
    rpcLastResort: [],
    nativeSymbol: "ETH",
    nativeFeed: "ETH",
    explorer: "https://robinhoodchain.blockscout.com",
    wrapped: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
    usdc: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    stableSymbol: "USDG",
    factories: [
      { dex: "uniswap-v2", kind: "v2", address: "0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f" },
      { dex: "uniswap-v3", kind: "v3", address: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA" },
    ],
    v4: {
      poolManager: "0x8366a39CC670B4001A1121B8F6A443A643e40951",
      stateView: "0xF3334192D15450CdD385c8B70e03f9A6bD9E673b",
      quoter: "0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94",
    },
    v4Hooks: [
      "0xE5e702641Ea86F4ae6cC3cDaeD2B886f976Be044",
      "0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc",
    ],
  },
  ink: {
    id: 57073,
    name: "ink",
    rpc: envRpc("INK_RPC_URL", "https://rpc-gel.inkonchain.com"),
    rpcFallbacks: envRpcFallbacks("INK_RPC_FALLBACKS", [
      "https://rpc-gel.inkonchain.com",
      "https://rpc-ten.inkonchain.com",
      "https://ink.drpc.org",
    ]),
    rpcLastResort: [],
    nativeSymbol: "ETH",
    nativeFeed: "ETH",
    explorer: "https://explorer.inkonchain.com",
    wrapped: "0x4200000000000000000000000000000000000006",
    usdc: "0x2D270e6886d130D724215A266106e6832161EAEd",
    stableSymbol: "USDC",
    factories: [
      { dex: "uniswap-v2", kind: "v2", address: "0xfe57A6BA1951F69aE2Ed4abe23e0f095DF500C04" },
      { dex: "uniswap-v3", kind: "v3", address: "0x640887A9ba3A9C53Ed27D0F7e8246A4F933f3424" },
    ],
    v4: {
      poolManager: "0x360e68faccca8ca495c1b759fd9eee466db9fb32",
      stateView: "0x76fd297e2d437cd7f76d50f01afe6160f86e9990",
      quoter: "0x8928074CA1b241D8Ec02815881c1Af11E8bC5219",
    },
    v4Hooks: [
      "0x09D861da2B4AE48910c1934B2d722428118965cc",
      "0xCc3481b6Dbae518fb710447F8b0c6E67302F3ffF",
      "0x86e981aCe694567edDf6EA362FC826F0752DfFFF",
      "0xE6486Ee5C2004D070443b29B5Cf4672133523FFf",
      "0x3A1A3782808868ff2228B7a0248Be416E19fBffF",
      "0x8C7bcD647CC0A0fC98bee8574D602Be5BC9b7fFf",
      "0xaAC738f140D529bc0662BDDd812964D843362088",
    ],
  },
};

export const SOLANA_RPC = envRpc("SOLANA_RPC_URL", "https://api.mainnet-beta.solana.com");
export const SOLANA_RPC_FALLBACKS = envRpcFallbacks("SOLANA_RPC_FALLBACKS", [
  "https://api.mainnet-beta.solana.com",
  "https://solana-mainnet.gateway.tatum.io",
]);

export function solanaRpcUrls() {
  return [...new Set([SOLANA_RPC, ...SOLANA_RPC_FALLBACKS].filter(Boolean))];
}

const FEEDS = {
  ethereum: {
    ETH: "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419",
    BTC: "0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c",
    SOL: "0x4ffC43a60e009B551865A93d232E33Fce9f01507",
    USDC: "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
    USDT: "0x3E7d1eAB13ad0104d2750B8863b489D65364e32D",
    DAI: "0xAed0c38402a5d19df6E4c03F4E2DceD6e29c1ee9",
    LINK: "0x2c1d072e956AFFC0D435Cb7AC38EF18d24d9127c",
    UNI: "0x553303d460EE0afB37EdFf9bE42922D8FF63220e",
    AAVE: "0x547a514d5e3769680Ce22B2361c10Ea13619e8a9",
    BNB: "0x14e613AC84a31f709eadbdF89C6CC390fDc9540A",
    MATIC: "0x7bAC85A8a13A4BcD8abb3eB7d6b4d632c5a57676",
  },
  base: {
    ETH: "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70",
    BTC: "0x64c911996D3c6aC71f9b455B1E8E7266BcbD848F",
    USDC: "0x7e860098F58bBFC8648a4311b374B1D669a2bc6B",
  },
};

const SYMBOL_ALIASES = {
  ETH: "ETH",
  ETHEREUM: "ETH",
  WETH: "ETH",
  BTC: "BTC",
  BITCOIN: "BTC",
  WBTC: "BTC",
  CBBTC: "BTC",
  CBBTCUSD: "BTC",
  SOL: "SOL",
  SOLANA: "SOL",
  USDC: "USDC",
  USDT: "USDT",
  DAI: "DAI",
  LINK: "LINK",
  UNI: "UNI",
  AAVE: "AAVE",
  ARB: "ARB",
  MATIC: "MATIC",
  POL: "MATIC",
  BNB: "BNB",
  BSC: "BNB",
};

const KNOWN_TOKENS = {
  base: {
    WETH: "0x4200000000000000000000000000000000000006",
    ETH: "0x4200000000000000000000000000000000000006",
    USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    CBBTC: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf",
  },
  ethereum: {
    WETH: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    ETH: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    USDT: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
    DAI: "0x6B175474E89094C44Da98b954EedeAC495271d0F",
    WBTC: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
    LINK: "0x514910771AF9Ca656af840dff83E8264EcF986CA",
    UNI: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984",
    AAVE: "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9",
  },
  robinhood: {
    WETH: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
    ETH: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
    USDG: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  },
  ink: {
    WETH: "0x4200000000000000000000000000000000000006",
    ETH: "0x4200000000000000000000000000000000000006",
    USDC: "0x2D270e6886d130D724215A266106e6832161EAEd",
  },
};

export function isEvmAddress(address) {
  return ADDRESS_RE.test(String(address || ""));
}
export function isSolanaAddress(address) {
  return SOLANA_RE.test(String(address || ""));
}
export function isEvmTxHash(hash) {
  return EVM_TX_HASH_RE.test(String(hash || ""));
}
export function isSolanaSignature(hash) {
  return SOLANA_SIG_RE.test(String(hash || ""));
}

const CHAIN_ALIASES = {
  eth: "ethereum",
  bnb: "bsc",
  matic: "polygon",
  sol: "solana",
  robinhood: "robinhood",
  "robinhood-chain": "robinhood",
  4663: "robinhood",
  ink: "ink",
  inkonchain: "ink",
  57073: "ink",
};

export function normalizeTradeChain(raw) {
  const key = String(raw || "").trim().toLowerCase();
  if (CHAIN_ALIASES[key]) return CHAIN_ALIASES[key];
  if (key === "solana") return "solana";
  return EVM_CHAINS[key] ? key : null;
}

export function normalizeEvmChain(raw) {
  const key = String(raw || "").trim().toLowerCase();
  if (CHAIN_ALIASES[key] && CHAIN_ALIASES[key] !== "solana") return CHAIN_ALIASES[key];
  return EVM_CHAINS[key] ? key : null;
}

export function chainRpcUrls(chain, { allowLastResort = null, skipBackoff = true } = {}) {
  const cfg = EVM_CHAINS[chain];
  if (!cfg) return [];
  const last = new Set((cfg.rpcLastResort || []).map((url) => String(url)));
  const urls = [...new Set([cfg.rpc, ...(cfg.rpcFallbacks || [])].filter(Boolean))];
  const ordered = [...urls.filter((url) => !last.has(url)), ...urls.filter((url) => last.has(url))];
  const permitLastResort = allowLastResort == null ? rpcPolicy.getStore()?.allowLastResort !== false : allowLastResort;
  const usable = permitLastResort ? ordered : ordered.filter((url) => !last.has(url));
  if (!skipBackoff) return usable;
  const now = Date.now();
  const ready = usable.filter((url) => (rpcBackoffUntil.get(url) || 0) <= now);
  return ready.length ? ready : usable;
}

export function runAsBackgroundRpc(fn) {
  return rpcPolicy.run({ allowLastResort: false }, fn);
}

export function noteRpcBackoff(url, error) {
  const text = String(error?.message || error || "");
  if (!/HTTP 429|rate limit|usage limit|too many requests|limit exceeded/i.test(text)) return;
  const prev = rpcBackoffUntil.get(url) || 0;
  const waitMs = prev > Date.now() ? Math.min(120_000, (prev - Date.now()) * 2) : 15_000;
  rpcBackoffUntil.set(url, Date.now() + waitMs);
}

export function rpcBackoffSnapshot() {
  const now = Date.now();
  return [...rpcBackoffUntil.entries()]
    .filter(([, until]) => until > now)
    .map(([url, until]) => ({ url: redactRpcUrl(url), until: new Date(until).toISOString() }));
}

function round(n, digits = 6) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function pad32(hex) {
  return String(hex || "").replace(/^0x/, "").toLowerCase().padStart(64, "0");
}

function encodeAddressArg(address) {
  return pad32(address);
}

function encodeUintArg(value) {
  return pad32(BigInt(value).toString(16));
}

function decodeUint(data, index = 0) {
  const hex = String(data || "0x").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (!slice) return 0n;
  return BigInt("0x" + slice);
}

function decodeInt(data, index = 0) {
  const value = decodeUint(data, index);
  const signBit = 1n << 255n;
  return value >= signBit ? value - (1n << 256n) : value;
}

function decodeAddress(data, index = 0) {
  const hex = String(data || "0x").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (!slice) return ZERO_ADDRESS;
  return ("0x" + slice.slice(24)).toLowerCase();
}

function decodeString(data) {
  const hex = String(data || "0x").replace(/^0x/, "");
  if (!hex) return null;
  if (hex.length === 64) {
    const buf = Buffer.from(hex, "hex");
    const text = buf.toString("utf8").replace(/\0/g, "").trim();
    return text || null;
  }
  try {
    const offset = Number(decodeUint(data, 0));
    const len = Number(decodeUint("0x" + hex.slice(offset * 2), 0));
    const start = offset * 2 + 64;
    const bytes = Buffer.from(hex.slice(start, start + len * 2), "hex");
    const text = bytes.toString("utf8").replace(/\0/g, "").trim();
    return text || null;
  } catch {
    return null;
  }
}

const rpcHealthByUrl = new Map();

function noteRpcHealth(url, { ok, latencyMs, error = null }) {
  rpcHealthByUrl.set(String(url), {
    url: String(url),
    ok: Boolean(ok),
    latencyMs: Math.round(Number(latencyMs) || 0),
    error: error ? String(error) : null,
    checkedAt: new Date().toISOString(),
    checkedAtMs: Date.now(),
  });
}

async function rpcCall(url, method, params, { ttlMs = CACHE_TTLS.gas, timeoutMs = RPC_TIMEOUT_MS, chain = null } = {}) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const started = Date.now();
  try {
    if (chain) chargeBatchRpcIfNetwork(chain, `rpc:${url}:${method}:${body}`, ttlMs);
    noteRpcCall(method);
    const data = await cachedJson(url, {
      method: "POST",
      body,
      timeoutMs,
      ttlMs,
      headers: { "content-type": "application/json" },
      key: `rpc:${url}:${method}:${body}`,
    });
    if (data?.error) throw new Error(data.error.message || "RPC error");
    noteRpcHealth(url, { ok: true, latencyMs: Date.now() - started });
    return data.result;
  } catch (err) {
    noteRpcHealth(url, { ok: false, latencyMs: Date.now() - started, error: err?.message || err });
    noteRpcBackoff(url, err);
    throw err;
  }
}

export async function rpcCallWithFallback(urls, method, params, options = {}) {
  const unique = [...new Set((urls || []).filter(Boolean))];
  if (!unique.length) throw new Error("RPC unavailable");
  const timeoutMs = options.timeoutMs ?? RPC_TIMEOUT_MS;
  const hedgeMs = Math.max(50, Math.min(options.hedgeMs ?? RPC_HEDGE_MS, timeoutMs));

  if (unique.length === 1) {
    return rpcCall(unique[0], method, params, { ...options, timeoutMs });
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    let startedCount = 0;
    let failures = 0;
    let lastError = null;
    const timers = [];

    const clearTimers = () => {
      for (const timer of timers) clearTimeout(timer);
    };

    const succeed = (value) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolve(value);
    };

    const failOne = (err) => {
      failures += 1;
      lastError = err;
      if (settled) return;
      if (startedCount < unique.length) {
        startNext();
        return;
      }
      if (failures >= unique.length) {
        settled = true;
        clearTimers();
        reject(lastError || new Error("RPC unavailable"));
      }
    };

    const startNext = () => {
      if (settled || startedCount >= unique.length) return;
      const url = unique[startedCount];
      startedCount += 1;
      rpcCall(url, method, params, { ...options, timeoutMs }).then(succeed).catch(failOne);
    };

    startNext();
    for (let i = 1; i < unique.length; i += 1) {
      timers.push(setTimeout(() => startNext(), hedgeMs * i));
    }
  });
}

export async function evmRpc(chain, method, params, options) {
  const cfg = EVM_CHAINS[chain];
  if (!cfg) throw new Error(`Unknown EVM chain ${chain}`);
  const budget = trialAbuseGuard.consumeUnpaidRpc(chain);
  if (!budget.allowed) {
    const err = new Error(`Unpaid RPC budget exhausted for ${chain}`);
    err.code = "UNPAID_RPC_BUDGET";
    throw err;
  }
  return rpcCallWithFallback(chainRpcUrls(chain), method, params, { ...options, chain });
}

export async function solanaRpc(method, params, options) {
  const budget = trialAbuseGuard.consumeUnpaidRpc("solana");
  if (!budget.allowed) {
    const err = new Error("Unpaid RPC budget exhausted for solana");
    err.code = "UNPAID_RPC_BUDGET";
    throw err;
  }
  return rpcCallWithFallback(solanaRpcUrls(), method, params, {
    ttlMs: CACHE_TTLS.safety,
    timeoutMs: SOLANA_RPC_TIMEOUT_MS,
    ...options,
    chain: "solana",
  });
}

function chainHealthFromUrls(chain, urls) {
  const rows = urls.map((url) => rpcHealthByUrl.get(url)).filter(Boolean);
  const healthy = rows.find((row) => row.ok);
  const latest = rows.slice().sort((a, b) => b.checkedAtMs - a.checkedAtMs)[0] || null;
  const active = healthy || latest;
  return {
    chain,
    status: healthy ? "ok" : rows.length ? "degraded" : "unknown",
    latencyMs: active?.latencyMs ?? null,
    activeRpc: redactRpcUrl(healthy?.url || urls[0] || null),
    fallbackRpc: redactRpcUrl(urls.find((url) => url !== (healthy?.url || urls[0])) || null),
    rpcs: urls.map((url) => {
      const row = rpcHealthByUrl.get(url);
      return {
        url: redactRpcUrl(url),
        status: row ? (row.ok ? "ok" : "degraded") : "unknown",
        latencyMs: row?.latencyMs ?? null,
        lastResort: Boolean(
          (chain !== "solana" && (EVM_CHAINS[chain]?.rpcLastResort || []).includes(url))
        ),
      };
    }),
    checkedAt: active?.checkedAt || null,
  };
}

export function snapshotRpcHealth() {
  const chains = {};
  for (const chain of Object.keys(EVM_CHAINS)) {
    chains[chain] = chainHealthFromUrls(chain, chainRpcUrls(chain, { skipBackoff: false }));
  }
  chains.solana = chainHealthFromUrls("solana", solanaRpcUrls());
  return chains;
}

async function probeOneChain(chain, timeoutMs) {
  const started = Date.now();
  try {
    if (chain === "solana") {
      await solanaRpc("getSlot", [], { ttlMs: CACHE_TTLS.rpcHealth, timeoutMs, hedgeMs: 250 });
    } else {
      await evmRpc(chain, "eth_blockNumber", [], { ttlMs: CACHE_TTLS.rpcHealth, timeoutMs, hedgeMs: 250 });
    }
    return { chain, ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return { chain, ok: false, latencyMs: Date.now() - started, error: String(err?.message || err) };
  }
}

export async function probeRpcHealth({ timeoutMs = 1500 } = {}) {
  return cachedCompute(
    "rpc-health:probe",
    async () => {
      const chains = [...Object.keys(EVM_CHAINS), "solana"];
      await Promise.allSettled(chains.map((chain) => probeOneChain(chain, timeoutMs)));
      return snapshotRpcHealth();
    },
    { ttlMs: CACHE_TTLS.rpcHealth, staleTtlMs: 60_000, swr: true }
  );
}

export async function ethCall(chain, to, data, ttlMs = CACHE_TTLS.price, blockTag = "latest") {
  const result = await evmRpc(chain, "eth_call", [{ to, data }, blockTag || "latest"], { ttlMs });
  return result || "0x";
}

export async function readChainlinkUsd(symbol, preferredChain = "ethereum") {
  const feedSymbol = SYMBOL_ALIASES[String(symbol || "").toUpperCase()];
  if (!feedSymbol) return null;
  const chains = preferredChain === "base" ? ["base", "ethereum"] : ["ethereum", "base"];
  for (const chain of chains) {
    const feed = FEEDS[chain]?.[feedSymbol];
    if (!feed) continue;
    try {
      const [roundData, decimalsHex] = await Promise.all([
        ethCall(chain, feed, SELECTORS.latestRoundData, CACHE_TTLS.price),
        ethCall(chain, feed, SELECTORS.decimals, CACHE_TTLS.metadata),
      ]);
      const answer = decodeInt(roundData, 1);
      const decimals = Number(decodeUint(decimalsHex, 0) || 8n);
      if (answer <= 0n) continue;
      return {
        symbol: feedSymbol,
        priceUsd: Number(answer) / 10 ** decimals,
        feed,
        chain,
        source: "Chainlink AggregatorV3 latestRoundData",
      };
    } catch {
      // try the next chain
    }
  }
  return null;
}

export async function readNativeUsd(chain) {
  const cfg = EVM_CHAINS[chain];
  if (!cfg) return null;
  const quote = await readChainlinkUsd(cfg.nativeFeed, chain === "base" ? "base" : "ethereum");
  return quote?.priceUsd ?? null;
}

async function readErc20Meta(chain, address) {
  const [nameHex, symbolHex, decimalsHex, supplyHex] = await Promise.all([
    ethCall(chain, address, SELECTORS.name, CACHE_TTLS.metadata).catch(() => "0x"),
    ethCall(chain, address, SELECTORS.symbol, CACHE_TTLS.metadata).catch(() => "0x"),
    ethCall(chain, address, SELECTORS.decimals, CACHE_TTLS.metadata).catch(() => "0x"),
    ethCall(chain, address, SELECTORS.totalSupply, CACHE_TTLS.safety).catch(() => "0x"),
  ]);
  const decimals = decimalsHex && decimalsHex !== "0x" ? Number(decodeUint(decimalsHex, 0)) : null;
  return {
    name: decodeString(nameHex),
    symbol: decodeString(symbolHex),
    decimals: Number.isFinite(decimals) ? decimals : null,
    totalSupply: supplyHex && supplyHex !== "0x" ? decodeUint(supplyHex, 0).toString() : null,
  };
}

async function readOwner(chain, address) {
  for (const selector of [SELECTORS.owner, SELECTORS.getOwner]) {
    try {
      const raw = await ethCall(chain, address, selector, CACHE_TTLS.metadata);
      if (raw && raw !== "0x") return decodeAddress(raw, 0);
    } catch {
      // try next selector
    }
  }
  return null;
}

function hasOpcode(hex, opcode) {
  let i = 0;
  while (i < hex.length) {
    const op = hex.slice(i, i + 2);
    i += 2;
    const n = Number.parseInt(op, 16);
    if (n >= 0x60 && n <= 0x7f) i += (n - 0x5f) * 2;
    else if (op === opcode) return true;
  }
  return false;
}

function bytecodeFlags(code) {
  const hex = String(code || "0x").replace(/^0x/, "").toLowerCase();
  const has = (sels) => sels.some((sel) => hex.includes(sel));
  return {
    bytecodeSize: hex.length / 2,
    mintSelector: has(BYTECODE_SELECTORS.mint),
    pauseSelector: has(BYTECODE_SELECTORS.pause),
    blacklistSelector: has(BYTECODE_SELECTORS.blacklist),
    setFeeSelector: has(BYTECODE_SELECTORS.setFee),
    selfdestruct: hasOpcode(hex, "ff"),
    delegatecall: hasOpcode(hex, "f4"),
    eip1167: hex.startsWith("363d3d373d3d3d363d73"),
  };
}

export async function inspectEvmToken(chain, address, { includePools = true } = {}) {
  const token = String(address).toLowerCase();
  const [code, implSlot, adminSlot, zosSlot] = await Promise.all([
    evmRpc(chain, "eth_getCode", [token, "latest"], { ttlMs: CACHE_TTLS.metadata }),
    evmRpc(chain, "eth_getStorageAt", [token, EIP1967_IMPLEMENTATION_SLOT, "latest"], { ttlMs: CACHE_TTLS.metadata }).catch(() => "0x"),
    evmRpc(chain, "eth_getStorageAt", [token, EIP1967_ADMIN_SLOT, "latest"], { ttlMs: CACHE_TTLS.metadata }).catch(() => "0x"),
    evmRpc(chain, "eth_getStorageAt", [token, ZEPPELINOS_IMPLEMENTATION_SLOT, "latest"], { ttlMs: CACHE_TTLS.metadata }).catch(() => "0x"),
  ]);
  if (!code || code === "0x" || code === "0x0") {
    const err = new Error("No contract bytecode at this address.");
    err.status = 404;
    throw err;
  }
  const flags = bytecodeFlags(code);
  const implementation1967 = decodeAddress(implSlot || "0x", 0);
  const implementationZos = decodeAddress(zosSlot || "0x", 0);
  const implementation =
    implementation1967 && implementation1967 !== ZERO_ADDRESS
      ? implementation1967
      : implementationZos && implementationZos !== ZERO_ADDRESS
        ? implementationZos
        : null;
  const admin = decodeAddress(adminSlot || "0x", 0);
  const [meta, owner, pools] = await Promise.all([
    readErc20Meta(chain, token),
    readOwner(chain, token),
    includePools ? findTokenPools(chain, token) : Promise.resolve([]),
  ]);
  return {
    chain,
    address: token,
    ...meta,
    owner,
    ownerRenounced: owner ? DEAD_ADDRESSES.has(owner) : null,
    proxy: flags.eip1167 || Boolean(implementation),
    implementation,
    proxyAdmin: admin !== ZERO_ADDRESS ? admin : null,
    ...flags,
    pools,
  };
}

export async function inspectSolanaMint(mint) {
  const info = await solanaRpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]);
  const parsed = info?.value?.data?.parsed?.info;
  if (!parsed) {
    const err = new Error("No SPL mint account found.");
    err.status = 404;
    throw err;
  }
  let largest = [];
  try {
    const top = await solanaRpc("getTokenLargestAccounts", [mint]);
    largest = Array.isArray(top?.value) ? top.value : [];
  } catch {
    largest = [];
  }
  const supply = Number(parsed.supply || 0);
  const decimals = Number(parsed.decimals || 0);
  const uiSupply = decimals >= 0 ? supply / 10 ** decimals : supply;
  const holders = largest.slice(0, 10).map((row) => {
    const amount = Number(row.uiAmount ?? row.amount ?? 0);
    const percent = uiSupply > 0 ? (amount / uiSupply) * 100 : 0;
    return { address: row.address || null, amount, percent: round(percent, 2) };
  });
  const top10HoldersPct = round(holders.reduce((s, h) => s + (h.percent || 0), 0), 2);
  return {
    mint,
    mintAuthority: parsed.mintAuthority ?? null,
    freezeAuthority: parsed.freezeAuthority ?? null,
    supply: parsed.supply ?? null,
    decimals,
    isInitialized: Boolean(parsed.isInitialized),
    holders,
    top10HoldersPct,
  };
}

export async function inspectEvmWallet(chain, address) {
  const wallet = String(address).toLowerCase();
  const [balanceHex, nonceHex, code] = await Promise.all([
    evmRpc(chain, "eth_getBalance", [wallet, "latest"], { ttlMs: CACHE_TTLS.wallet }),
    evmRpc(chain, "eth_getTransactionCount", [wallet, "latest"], { ttlMs: CACHE_TTLS.wallet }),
    evmRpc(chain, "eth_getCode", [wallet, "latest"], { ttlMs: CACHE_TTLS.wallet }),
  ]);
  const nativeUsd = await readNativeUsd(chain);
  const balanceWei = BigInt(balanceHex || "0x0");
  const nativeBalance = Number(balanceWei) / 1e18;
  const isContract = Boolean(code && code !== "0x" && code !== "0x0");
  return {
    address: wallet,
    chain,
    nativeBalance: round(nativeBalance, 8),
    nativeBalanceUsd: nativeUsd == null ? null : round(nativeBalance * nativeUsd, 4),
    nonce: Number(BigInt(nonceHex || "0x0")),
    isContract,
    bytecodeSize: isContract ? (String(code).length - 2) / 2 : 0,
  };
}

async function readV2Pool(chain, pair, factory) {
  const [token0, token1, reserves] = await Promise.all([
    ethCall(chain, pair, SELECTORS.token0, CACHE_TTLS.dex),
    ethCall(chain, pair, SELECTORS.token1, CACHE_TTLS.dex),
    ethCall(chain, pair, SELECTORS.getReserves, CACHE_TTLS.dex),
  ]);
  return {
    pairAddress: pair.toLowerCase(),
    dexId: factory.dex,
    kind: "v2",
    token0: decodeAddress(token0, 0),
    token1: decodeAddress(token1, 0),
    reserve0: decodeUint(reserves, 0),
    reserve1: decodeUint(reserves, 1),
  };
}

async function readV3Pool(chain, pool, factory, fee = null) {
  const [token0, token1, slot0, liquidity, feeRaw] = await Promise.all([
    ethCall(chain, pool, SELECTORS.token0, CACHE_TTLS.dex),
    ethCall(chain, pool, SELECTORS.token1, CACHE_TTLS.dex),
    ethCall(chain, pool, SELECTORS.slot0, CACHE_TTLS.dex),
    ethCall(chain, pool, SELECTORS.liquidity, CACHE_TTLS.dex),
    fee == null ? ethCall(chain, pool, SELECTORS.fee, CACHE_TTLS.dex).catch(() => "0x") : Promise.resolve(null),
  ]);
  const decodedFee = fee != null ? Number(fee) : feeRaw && feeRaw !== "0x" ? Number(decodeUint(feeRaw, 0)) : null;
  return {
    pairAddress: pool.toLowerCase(),
    dexId: factory.dex,
    kind: "v3",
    token0: decodeAddress(token0, 0),
    token1: decodeAddress(token1, 0),
    sqrtPriceX96: decodeUint(slot0, 0),
    liquidity: liquidity && liquidity !== "0x" ? decodeUint(liquidity, 0) : 0n,
    fee: Number.isFinite(decodedFee) ? decodedFee : null,
  };
}

async function lookupFactoryPools(chain, factory, tokenA, tokenB) {
  const a = encodeAddressArg(tokenA);
  const b = encodeAddressArg(tokenB);
  if (factory.kind === "v2") {
    const raw = await ethCall(chain, factory.address, SELECTORS.getPair + a + b, CACHE_TTLS.dex);
    const pair = decodeAddress(raw, 0);
    if (!pair || pair === ZERO_ADDRESS) return { pools: [], complete: true };
    return { pools: [await readV2Pool(chain, pair, factory)], complete: true };
  }
  if (factory.kind === "v3") {
    const settled = await Promise.allSettled(
      V3_FEE_TIERS.map((fee) => ethCall(chain, factory.address, SELECTORS.getPool + a + b + encodeUintArg(fee), CACHE_TTLS.dex))
    );
    let lastError = null;
    let sawSuccess = false;
    let complete = true;
    const pools = [];
    for (let i = 0; i < settled.length; i += 1) {
      const item = settled[i];
      if (item.status !== "fulfilled") {
        lastError = item.reason;
        complete = false;
        continue;
      }
      sawSuccess = true;
      const pool = decodeAddress(item.value, 0);
      if (pool && pool !== ZERO_ADDRESS) {
        try {
          pools.push(await readV3Pool(chain, pool, factory, V3_FEE_TIERS[i]));
        } catch (err) {
          lastError = err;
          complete = false;
        }
      }
    }
    if (!sawSuccess && lastError) throw lastError;
    return { pools, complete };
  }
  if (factory.kind === "aero") {
    const stables = [0, 1];
    const settled = await Promise.allSettled(
      stables.map((stable) =>
        ethCall(chain, factory.address, SELECTORS.getPoolStable + a + b + encodeUintArg(stable), CACHE_TTLS.dex)
      )
    );
    let lastError = null;
    let sawSuccess = false;
    let complete = true;
    const pools = [];
    for (const item of settled) {
      if (item.status !== "fulfilled") {
        lastError = item.reason;
        complete = false;
        continue;
      }
      sawSuccess = true;
      const pool = decodeAddress(item.value, 0);
      if (pool && pool !== ZERO_ADDRESS) {
        try {
          pools.push(await readV2Pool(chain, pool, factory));
        } catch {
          try {
            pools.push(await readV3Pool(chain, pool, factory));
          } catch (err) {
            lastError = err;
            complete = false;
          }
        }
      }
    }
    if (!sawSuccess && lastError) throw lastError;
    return { pools, complete };
  }
  return { pools: [], complete: true };
}

export function rankDiscoveredPools(pools) {
  const list = Array.isArray(pools) ? [...pools] : [];
  list.sort((a, b) => {
    const liqDiff = (Number(b.liquidityUsd) || 0) - (Number(a.liquidityUsd) || 0);
    if (liqDiff) return liqDiff;
    const aLive = a?.kind === "v2" ? (a.reserve0 > 0n && a.reserve1 > 0n) : (a?.liquidity || 0n) > 0n;
    const bLive = b?.kind === "v2" ? (b.reserve0 > 0n && b.reserve1 > 0n) : (b?.liquidity || 0n) > 0n;
    return Number(bLive) - Number(aLive);
  });
  return list;
}

export function poolHasTradableLiquidity(pool) {
  if (!pool) return false;
  if (pool.kind === "v2") return pool.reserve0 > 0n && pool.reserve1 > 0n;
  if (pool.liquidity > 0n) return true;
  const usd = Number(pool.liquidityUsd);
  return Number.isFinite(usd) && usd > 0;
}

const V4_GET_SLOT0 = "0xc815641c";
const V4_GET_LIQUIDITY = "0xfa6793d5";
const V4_FEE_TICKS = [
  [0, 60],
  [500, 10],
  [3000, 60],
  [10000, 200],
  [8388608, 60],
];

function sortCurrencies(a, b) {
  const left = String(a || "").toLowerCase();
  const right = String(b || "").toLowerCase();
  return left < right ? [left, right] : [right, left];
}

export function v4PoolId({ currency0, currency1, fee, tickSpacing, hooks }) {
  const [c0, c1] = sortCurrencies(currency0, currency1);
  return keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
      ],
      [c0, c1, Number(fee) || 0, Number(tickSpacing) || 0, hooks || ZERO_ADDRESS]
    )
  );
}

export async function readV4Pool(chain, poolKey, { stateView } = {}) {
  const cfg = EVM_CHAINS[chain];
  const view = stateView || cfg?.v4?.stateView;
  if (!view || !poolKey) return null;
  const poolId = poolKey.poolId || v4PoolId(poolKey);
  const idArg = String(poolId).replace(/^0x/, "").padStart(64, "0");
  try {
    const [slot0, liquidity] = await Promise.all([
      ethCall(chain, view, V4_GET_SLOT0 + idArg, CACHE_TTLS.dex),
      ethCall(chain, view, V4_GET_LIQUIDITY + idArg, CACHE_TTLS.dex).catch(() => "0x"),
    ]);
    const sqrtPriceX96 = decodeUint(slot0, 0);
    if (!sqrtPriceX96) return null;
    const [token0, token1] = sortCurrencies(poolKey.currency0, poolKey.currency1);
    return {
      pairAddress: poolId.toLowerCase(),
      dexId: poolKey.hooks && poolKey.hooks !== ZERO_ADDRESS ? "uniswap-v4-hooked" : "uniswap-v4",
      kind: "v4",
      token0: token0 === ZERO_ADDRESS ? cfg.wrapped.toLowerCase() : token0,
      token1: token1 === ZERO_ADDRESS ? cfg.wrapped.toLowerCase() : token1,
      sqrtPriceX96,
      liquidity: liquidity && liquidity !== "0x" ? decodeUint(liquidity, 0) : 0n,
      fee: Number(poolKey.fee || 0),
      tickSpacing: Number(poolKey.tickSpacing || 0),
      hooks: String(poolKey.hooks || ZERO_ADDRESS).toLowerCase(),
      poolId: poolId.toLowerCase(),
      stateView: view.toLowerCase(),
    };
  } catch {
    return null;
  }
}

async function mapLimit(items, limit, fn) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return [];
  const out = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, list.length)) }, async () => {
    while (next < list.length) {
      const index = next;
      next += 1;
      out[index] = await fn(list[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

function v4CandidateKeys(chain, token, extraKeys = []) {
  const cfg = EVM_CHAINS[chain];
  const quotes = [...new Set([ZERO_ADDRESS, cfg.wrapped, cfg.usdc, ...knownStableQuotes(chain)].map((v) => String(v).toLowerCase()))];
  const hooks = [...new Set([ZERO_ADDRESS, ...(cfg.v4Hooks || [])].map((v) => String(v).toLowerCase()))];
  const keys = [];
  for (const key of extraKeys) {
    if (key) keys.push(key);
  }
  for (const quote of quotes) {
    if (quote === token.toLowerCase()) continue;
    for (const [fee, tickSpacing] of V4_FEE_TICKS) {
      keys.push({
        currency0: quote,
        currency1: token,
        fee,
        tickSpacing,
        hooks: ZERO_ADDRESS,
      });
    }
    for (const hook of hooks) {
      if (hook === ZERO_ADDRESS) continue;
      for (const [fee, tickSpacing] of [
        [0, 60],
        [8388608, 60],
      ]) {
        keys.push({
          currency0: quote,
          currency1: token,
          fee,
          tickSpacing,
          hooks: hook,
        });
      }
    }
  }
  return keys;
}

async function findV4Pools(chain, token, extraKeys = []) {
  const cfg = EVM_CHAINS[chain];
  if (!cfg?.v4?.stateView) return [];
  const found = [];
  const seen = new Set();
  const pools = await mapLimit(v4CandidateKeys(chain, token, extraKeys), 8, (poolKey) => readV4Pool(chain, poolKey));
  for (const pool of pools) {
    if (!pool || seen.has(pool.poolId)) continue;
    seen.add(pool.poolId);
    found.push(pool);
  }
  return found;
}

async function findTokenPoolsUncached(chain, token, extraV4Keys = []) {
  const cfg = EVM_CHAINS[chain];
  if (!cfg) return [];
  const quotes = [...new Set([cfg.wrapped, cfg.usdc, ...knownStableQuotes(chain)].map((v) => String(v).toLowerCase()))];
  const lookups = [];
  for (const factory of cfg.factories) {
    for (const quote of quotes) {
      if (quote === token.toLowerCase()) continue;
      lookups.push(lookupFactoryPools(chain, factory, token, quote));
    }
  }
  const settled = await Promise.allSettled(lookups);
  const found = [];
  const seen = new Set();
  let failures = 0;
  let complete = true;
  let lastError = null;
  for (const item of settled) {
    if (item.status === "fulfilled") {
      if (item.value?.complete === false) complete = false;
      for (const pool of item.value?.pools || []) {
        const id = String(pool?.pairAddress || "").toLowerCase();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        found.push(pool);
      }
    } else {
      failures += 1;
      complete = false;
      lastError = item.reason;
    }
  }
  const attempts = lookups.length;
  try {
    const v4Pools = await findV4Pools(chain, token, extraV4Keys);
    found.push(...v4Pools);
  } catch (err) {
    lastError = lastError || err;
    complete = false;
    if (!found.length && attempts > 0 && failures === attempts) {
      throw err;
    }
  }
  if (!found.length && attempts > 0 && failures === attempts) {
    throw lastError || new Error("Public RPC unavailable for DEX pool reads");
  }
  const priced = await Promise.all(found.map((pool) => enrichPool(chain, pool, token)));
  const live = priced.filter((pool) => poolHasTradableLiquidity(pool) || Number(pool.liquidityUsd) > 0);
  return {
    pools: rankDiscoveredPools(live.length ? live : priced),
    complete,
  };
}

export async function findTokenPoolDiscovery(chain, token, { extraV4Keys = [] } = {}) {
  const extraKey = extraV4Keys
    .map((key) => key?.poolId || `${key?.currency0 || ""}:${key?.currency1 || ""}:${key?.fee || ""}:${key?.hooks || ""}`)
    .join(",");
  return cachedCompute(
    `pools:${chain}:${String(token).toLowerCase()}:${extraKey}`,
    () => findTokenPoolsUncached(chain, token, extraV4Keys),
    { ttlMs: CACHE_TTLS.liquidity, cacheIf: (result) => result?.complete === true && Array.isArray(result.pools) }
  );
}

export async function findTokenPools(chain, token, options = {}) {
  const discovery = await findTokenPoolDiscovery(chain, token, options);
  return Array.isArray(discovery?.pools) ? discovery.pools : [];
}

async function tokenDecimals(chain, address) {
  try {
    const raw = await ethCall(chain, address, SELECTORS.decimals, CACHE_TTLS.metadata);
    return Number(decodeUint(raw, 0));
  } catch {
    return 18;
  }
}

async function quoteUsd(chain, address) {
  const cfg = EVM_CHAINS[chain];
  const lower = address.toLowerCase();
  if (lower === cfg.wrapped.toLowerCase()) return readNativeUsd(chain);
  if (lower === cfg.usdc.toLowerCase()) {
    const stable = cfg.stableSymbol || "USDC";
    if (stable !== "USDC") {
      const feed = await readChainlinkUsd(stable, chain === "base" ? "base" : "ethereum");
      return feed?.priceUsd ?? 1;
    }
    const usdc = await readChainlinkUsd("USDC", chain === "base" ? "base" : "ethereum");
    return usdc?.priceUsd ?? 1;
  }
  const knownStable = knownStableQuotes(chain).some((addr) => String(addr).toLowerCase() === lower);
  if (knownStable) return 1;
  const meta = await readErc20Meta(chain, address).catch(() => null);
  if (meta?.symbol) {
    const feed = await readChainlinkUsd(meta.symbol, chain === "base" ? "base" : "ethereum");
    if (feed) return feed.priceUsd;
  }
  return null;
}

async function enrichPool(chain, pool, queriedToken) {
  const [dec0, dec1, meta0, meta1] = await Promise.all([
    tokenDecimals(chain, pool.token0),
    tokenDecimals(chain, pool.token1),
    readErc20Meta(chain, pool.token0).catch(() => ({})),
    readErc20Meta(chain, pool.token1).catch(() => ({})),
  ]);
  let priceToken1PerToken0 = null;
  let liquidityUsd = null;
  if (pool.kind === "v2" && pool.reserve0 > 0n && pool.reserve1 > 0n) {
    const r0 = Number(pool.reserve0) / 10 ** dec0;
    const r1 = Number(pool.reserve1) / 10 ** dec1;
    priceToken1PerToken0 = r0 > 0 ? r1 / r0 : null;
    const [usd0, usd1] = await Promise.all([quoteUsd(chain, pool.token0), quoteUsd(chain, pool.token1)]);
    if (usd0 != null) liquidityUsd = r0 * usd0 * 2;
    else if (usd1 != null) liquidityUsd = r1 * usd1 * 2;
  } else if ((pool.kind === "v3" || pool.kind === "v4") && pool.sqrtPriceX96 > 0n) {
    const ratio = Number(pool.sqrtPriceX96) / 2 ** 96;
    priceToken1PerToken0 = ratio * ratio * 10 ** (dec0 - dec1);
    const [usd0, usd1] = await Promise.all([quoteUsd(chain, pool.token0), quoteUsd(chain, pool.token1)]);
    if (pool.kind === "v3" && pool.pairAddress) {
      const [bal0, bal1] = await Promise.all([
        ethCall(chain, pool.token0, SELECTORS.balanceOf + encodeAddressArg(pool.pairAddress), CACHE_TTLS.dex).catch(() => "0x"),
        ethCall(chain, pool.token1, SELECTORS.balanceOf + encodeAddressArg(pool.pairAddress), CACHE_TTLS.dex).catch(() => "0x"),
      ]);
      const r0 = Number(decodeUint(bal0, 0)) / 10 ** dec0;
      const r1 = Number(decodeUint(bal1, 0)) / 10 ** dec1;
      if (usd0 != null && usd1 != null) liquidityUsd = r0 * usd0 + r1 * usd1;
      else if (usd0 != null) liquidityUsd = r0 * usd0 * 2;
      else if (usd1 != null) liquidityUsd = r1 * usd1 * 2;
    } else if (pool.liquidity > 0n) {
      const sqrtP = Number(pool.sqrtPriceX96) / 2 ** 96;
      if (sqrtP > 0) {
        const r0 = Number(pool.liquidity) / sqrtP / 10 ** dec0;
        const r1 = (Number(pool.liquidity) * sqrtP) / 10 ** dec1;
        if (usd0 != null && usd1 != null) liquidityUsd = r0 * usd0 + r1 * usd1;
        else if (usd0 != null) liquidityUsd = r0 * usd0 * 2;
        else if (usd1 != null) liquidityUsd = r1 * usd1 * 2;
      }
    }
  }

  const tokenIs0 = queriedToken && queriedToken.toLowerCase() === pool.token0;
  const [price0Usd, price1Usd] = await Promise.all([quoteUsd(chain, pool.token0), quoteUsd(chain, pool.token1)]);
  let queriedPriceUsd = null;
  if (queriedToken) {
    if (tokenIs0 && priceToken1PerToken0 != null && price1Usd != null) queriedPriceUsd = priceToken1PerToken0 * price1Usd;
    else if (!tokenIs0 && priceToken1PerToken0) queriedPriceUsd = price0Usd != null ? price0Usd / priceToken1PerToken0 : null;
    if (queriedPriceUsd == null) queriedPriceUsd = tokenIs0 ? price0Usd : price1Usd;
  }

  return {
    chainId: chain,
    dexId: pool.dexId,
    pairAddress: pool.pairAddress,
    url: null,
    baseToken: { address: pool.token0, name: meta0.name || null, symbol: meta0.symbol || null },
    quoteToken: { address: pool.token1, name: meta1.name || null, symbol: meta1.symbol || null },
    tokenSide: queriedToken ? (tokenIs0 ? "base" : "quote") : null,
    priceUsd: queriedPriceUsd == null ? null : round(queriedPriceUsd, 8),
    priceChange24hPct: null,
    liquidityUsd: liquidityUsd == null ? null : round(liquidityUsd, 2),
    volume24hUsd: null,
    txns24h: { buys: 0, sells: 0, buySellRatio: null },
    fdv: null,
    marketCap: null,
    kind: pool.kind,
    fee: pool.fee ?? null,
    liquidity: pool.liquidity ?? null,
    reserve0: pool.reserve0 ?? null,
    reserve1: pool.reserve1 ?? null,
  };
}

export async function priceTokenOnChain(chain, address) {
  const token = String(address).toLowerCase();
  const cfg = EVM_CHAINS[chain];
  if (token === cfg.wrapped.toLowerCase()) {
    const native = await readChainlinkUsd(cfg.nativeFeed, chain === "base" ? "base" : "ethereum");
    const meta = await readErc20Meta(chain, token).catch(() => ({}));
    return {
      priceUsd: native?.priceUsd ?? null,
      symbol: meta.symbol || cfg.nativeSymbol,
      decimals: meta.decimals ?? 18,
      source: native?.source || "Chainlink AggregatorV3 latestRoundData",
      liquidityUsd: null,
    };
  }
  const meta = await readErc20Meta(chain, token).catch(() => ({}));
  if (meta.symbol) {
    const feed = await readChainlinkUsd(meta.symbol, chain === "base" ? "base" : "ethereum");
    if (feed) {
      return {
        priceUsd: feed.priceUsd,
        symbol: meta.symbol,
        decimals: meta.decimals,
        source: feed.source,
        liquidityUsd: null,
      };
    }
  }
  const pools = await findTokenPools(chain, token);
  const best = pools.find((p) => p.priceUsd != null) || pools[0];
  if (!best || best.priceUsd == null) {
    const err = new Error("Price not found for this token.");
    err.status = 404;
    throw err;
  }
  return {
    priceUsd: best.priceUsd,
    symbol: meta.symbol || null,
    decimals: meta.decimals ?? null,
    source: "On-chain DEX pool reserves + Chainlink USD quote",
    liquidityUsd: best.liquidityUsd,
    pool: best,
  };
}

export async function priceSymbolOnChain(symbolRaw) {
  const symbol = String(symbolRaw || "").trim().toUpperCase();
  const feed = await readChainlinkUsd(symbol, "ethereum");
  if (!feed) {
    const err = new Error("Price not found for this symbol.");
    err.status = 404;
    throw err;
  }
  return feed;
}

export function resolveKnownToken(chain, query) {
  const raw = String(query || "").trim();
  if (isEvmAddress(raw)) return raw;
  const table = KNOWN_TOKENS[chain] || {};
  return table[raw.toUpperCase()] || null;
}

async function latestBlock(chain) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const hex = await evmRpc(chain, "eth_blockNumber", [], { ttlMs: CACHE_TTLS.gas });
      return Number(BigInt(hex));
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("Could not read latest block");
}

async function getLogs(chain, filter, ttlMs) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const logs = await evmRpc(chain, "eth_getLogs", [filter], { ttlMs, timeoutMs: RPC_TIMEOUT_MS });
      return Array.isArray(logs) ? logs : [];
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("Could not read logs");
}

function topicAddress(topic) {
  return decodeAddress(topic || "0x", 0);
}

export async function scanNewPools(chain, { blocks = 1200 } = {}) {
  const cfg = EVM_CHAINS[chain];
  const latest = await latestBlock(chain);
  const fromBlock = Math.max(0, latest - blocks);
  const rows = [];
  for (const factory of cfg.factories) {
    const topic = factory.kind === "v3" ? POOL_CREATED_TOPIC : PAIR_CREATED_TOPIC;
    try {
      const logs = await getLogs(
        chain,
        {
          address: factory.address,
          fromBlock: "0x" + fromBlock.toString(16),
          toBlock: "0x" + latest.toString(16),
          topics: [topic],
        },
        CACHE_TTLS.newPairs
      );
      for (const log of logs) {
        const token0 = topicAddress(log.topics?.[1]);
        const token1 = topicAddress(log.topics?.[2]);
        let pairAddress = null;
        if (factory.kind === "v3") pairAddress = decodeAddress(log.data, 1);
        else pairAddress = decodeAddress(log.data, 0);
        rows.push({
          chainId: chain,
          dexId: factory.dex,
          pairAddress,
          token0,
          token1,
          blockNumber: Number(BigInt(log.blockNumber || "0x0")),
        });
      }
    } catch {
      // factory may reject the log query
    }
  }
  const enriched = [];
  for (const row of rows.slice(-25)) {
    const [meta0, meta1] = await Promise.all([
      readErc20Meta(chain, row.token0).catch(() => ({})),
      readErc20Meta(chain, row.token1).catch(() => ({})),
    ]);
    let liquidityUsd = null;
    let priceUsd = null;
    try {
      const factory = cfg.factories.find((item) => item.dex === row.dexId) || cfg.factories[0];
      const raw = factory.kind === "v3" ? await readV3Pool(chain, row.pairAddress, factory) : await readV2Pool(chain, row.pairAddress, factory);
      const priced = await enrichPool(chain, raw, row.token0);
      liquidityUsd = priced.liquidityUsd;
      priceUsd = priced.priceUsd;
    } catch {
      liquidityUsd = null;
    }
    enriched.push({
      ...row,
      baseToken: { address: row.token0, name: meta0.name || null, symbol: meta0.symbol || null },
      quoteToken: { address: row.token1, name: meta1.name || null, symbol: meta1.symbol || null },
      liquidityUsd,
      priceUsd,
      pairAgeHours: null,
      blockAge: latest - row.blockNumber,
    });
  }
  enriched.sort((a, b) => b.blockNumber - a.blockNumber);
  return { latestBlock: latest, fromBlock, pools: enriched };
}

export async function scanTrendingPools(chain, { blocks = 400, limit = 10 } = {}) {
  const cfg = EVM_CHAINS[chain];
  const latest = await latestBlock(chain);
  const fromBlock = Math.max(0, latest - blocks);
  const candidates = [];
  const majors = [cfg.wrapped, cfg.usdc];
  for (const token of majors) {
    const pools = await findTokenPools(chain, token);
    for (const pool of pools.slice(0, 4)) candidates.push(pool);
  }
  try {
    const created = await scanNewPools(chain, { blocks: Math.min(blocks * 2, 1200) });
    for (const row of created.pools.slice(0, 8)) {
      candidates.push({
        pairAddress: row.pairAddress,
        dexId: row.dexId,
        chainId: chain,
        baseToken: row.baseToken,
        quoteToken: row.quoteToken,
        liquidityUsd: row.liquidityUsd,
        priceUsd: null,
      });
    }
  } catch {
    // keep major pools
  }

  const seen = new Set();
  const ranked = [];
  for (const pool of candidates) {
    const addr = String(pool.pairAddress || "").toLowerCase();
    if (!addr || seen.has(addr)) continue;
    seen.add(addr);
    let swaps = 0;
    try {
      const logs = await getLogs(
        chain,
        {
          address: addr,
          fromBlock: "0x" + fromBlock.toString(16),
          toBlock: "0x" + latest.toString(16),
          topics: [[SWAP_V2_TOPIC, SWAP_V3_TOPIC]],
        },
        CACHE_TTLS.trending
      );
      swaps = logs.length;
    } catch {
      swaps = 0;
    }
    ranked.push({
      pairAddress: addr,
      chain,
      dex: pool.dexId || null,
      tokenSymbol: pool.baseToken?.symbol || null,
      tokenAddress: pool.baseToken?.address || null,
      priceUsd: pool.priceUsd ?? null,
      volume24hUsd: null,
      volume1hUsd: null,
      liquidityUsd: pool.liquidityUsd ?? null,
      priceChange24hPct: null,
      txns24h: { buys: swaps, sells: 0, buySellRatio: null },
      txns1h: { buys: swaps, sells: 0 },
      recentSwapCount: swaps,
    });
  }
  ranked.sort((a, b) => b.recentSwapCount - a.recentSwapCount || (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  return ranked.slice(0, limit).map((row, index) => ({ rank: index + 1, ...row }));
}

export async function snapshotGasOnChain(chain) {
  const cfg = EVM_CHAINS[chain];
  const [gasHex, priorityHex, nativePriceUsd] = await Promise.all([
    evmRpc(chain, "eth_gasPrice", [], { ttlMs: CACHE_TTLS.gas }),
    evmRpc(chain, "eth_maxPriorityFeePerGas", [], { ttlMs: CACHE_TTLS.gas }).catch(() => null),
    readNativeUsd(chain),
  ]);
  const gasPriceWei = gasHex ? BigInt(gasHex) : null;
  const priorityWei = priorityHex ? BigInt(priorityHex) : null;
  const fee = (units) => {
    if (gasPriceWei == null) return { gas: units, native: null, usd: null };
    const native = Number(gasPriceWei * BigInt(units)) / 1e18;
    return {
      gas: units,
      native: round(native, 12),
      usd: nativePriceUsd == null ? null : round(native * nativePriceUsd, 6),
    };
  };
  return {
    chain,
    nativeSymbol: cfg.nativeSymbol,
    nativePriceUsd,
    gasPriceGwei: gasPriceWei == null ? null : round(Number(gasPriceWei) / 1e9, 6),
    maxPriorityFeeGwei: priorityWei == null ? null : round(Number(priorityWei) / 1e9, 6),
    transfer: fee(21000),
    swap: fee(150000),
    source: "public JSON-RPC + Chainlink USD feed",
  };
}

export async function buildOnchainReport() {
  const symbols = ["ETH", "BTC", "SOL", "USDC", "USDT", "DAI", "LINK", "UNI", "AAVE", "BNB", "MATIC"];
  const assets = [];
  const rows = await Promise.all(
    symbols.map(async (symbol) => {
      try {
        return await readChainlinkUsd(symbol, "ethereum");
      } catch {
        return null;
      }
    })
  );
  for (const row of rows) {
    if (row) assets.push({ symbol: row.symbol, priceUsd: round(row.priceUsd, 6), feed: row.feed, chain: row.chain });
  }
  let newPools = 0;
  try {
    const scanned = await Promise.race([
      scanNewPools("base", { blocks: 800 }),
      new Promise((resolve) => setTimeout(() => resolve({ pools: [] }), 4000)),
    ]);
    newPools = Array.isArray(scanned?.pools) ? scanned.pools.length : 0;
  } catch {
    newPools = 0;
  }
  return {
    report: "On-chain market snapshot",
    source: "Chainlink AggregatorV3 + public JSON-RPC",
    generatedAt: new Date().toISOString(),
    assetsTracked: assets.length,
    assets,
    baseNewPoolsRecent: newPools,
    note: "On-chain oracle and DEX data only, not financial advice.",
  };
}

function hexToBigInt(value) {
  if (value == null || value === "") return 0n;
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

function hexToNumber(value) {
  if (value == null || value === "") return null;
  try {
    return Number(BigInt(value));
  } catch {
    return null;
  }
}

export function decodeErc20Transfers(logs) {
  const rows = [];
  for (const log of Array.isArray(logs) ? logs : []) {
    const topics = Array.isArray(log?.topics) ? log.topics : [];
    if (String(topics[0] || "").toLowerCase() !== TRANSFER_TOPIC) continue;
    if (topics.length !== 3) continue;
    rows.push({
      token: String(log.address || "").toLowerCase() || null,
      from: topicAddress(topics[1]),
      to: topicAddress(topics[2]),
      rawAmount: decodeUint(log.data || "0x", 0).toString(),
    });
  }
  return rows;
}

export function evmTxStatus(tx, receipt) {
  if (!tx) return "pending";
  if (!receipt) return "pending";
  const status = receipt.status;
  if (status === "0x0" || status === 0 || status === "0") return "failed";
  return "confirmed";
}

export function solanaTxStatus(tx) {
  if (!tx) return "pending";
  if (tx.meta?.err) return "failed";
  return "confirmed";
}

export async function snapshotSolanaFees() {
  const [fees, native] = await Promise.all([
    solanaRpc("getRecentPrioritizationFees", [], { ttlMs: CACHE_TTLS.gas }).catch(() => []),
    readChainlinkUsd("SOL"),
  ]);
  const samples = (Array.isArray(fees) ? fees : [])
    .map((row) => Number(row?.prioritizationFee || 0))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
  const median = samples.length ? samples[Math.floor(samples.length / 2)] : 0;
  const nativePriceUsd = native?.priceUsd ?? null;
  const baseLamports = 5000;
  const nativeFee = baseLamports / 1e9;
  return {
    chain: "solana",
    nativeSymbol: "SOL",
    nativePriceUsd,
    priorityFeeMicroLamports: median,
    transfer: {
      lamports: baseLamports,
      native: round(nativeFee, 12),
      usd: nativePriceUsd == null ? null : round(nativeFee * nativePriceUsd, 6),
    },
    source: "Solana JSON-RPC getRecentPrioritizationFees + Chainlink USD feed",
  };
}

export async function lookupEvmTransaction(chain, hash) {
  const txHash = String(hash).toLowerCase();
  const [tx, receipt] = await Promise.all([
    evmRpc(chain, "eth_getTransactionByHash", [txHash], { ttlMs: CACHE_TTLS.tx }),
    evmRpc(chain, "eth_getTransactionReceipt", [txHash], { ttlMs: CACHE_TTLS.tx }),
  ]);
  const status = evmTxStatus(tx, receipt);
  const nativeUsd = await readNativeUsd(chain);
  const cfg = EVM_CHAINS[chain];
  const valueWei = tx ? hexToBigInt(tx.value) : 0n;
  const nativeValue = tx ? Number(valueWei) / 1e18 : null;
  const gasUsed = receipt ? hexToBigInt(receipt.gasUsed) : null;
  const gasPrice = receipt?.effectiveGasPrice
    ? hexToBigInt(receipt.effectiveGasPrice)
    : tx?.gasPrice
      ? hexToBigInt(tx.gasPrice)
      : null;
  const feeWei = gasUsed != null && gasPrice != null ? gasUsed * gasPrice : null;
  const feeNative = feeWei == null ? null : Number(feeWei) / 1e18;
  return {
    chain,
    hash: txHash,
    found: Boolean(tx),
    status,
    blockNumber: receipt ? hexToNumber(receipt.blockNumber) : tx ? hexToNumber(tx.blockNumber) : null,
    slot: null,
    from: tx?.from ? String(tx.from).toLowerCase() : null,
    to: tx?.to ? String(tx.to).toLowerCase() : null,
    nativeValue: nativeValue == null ? null : round(nativeValue, 12),
    nativeSymbol: cfg.nativeSymbol,
    fee: {
      gasUsed: gasUsed == null ? null : Number(gasUsed),
      gasPriceWei: gasPrice == null ? null : gasPrice.toString(),
      native: feeNative == null ? null : round(feeNative, 12),
      usd: feeNative == null || nativeUsd == null ? null : round(feeNative * nativeUsd, 6),
      nativeSymbol: cfg.nativeSymbol,
    },
    transfers: decodeErc20Transfers(receipt?.logs),
    source: "public JSON-RPC eth_getTransactionByHash + eth_getTransactionReceipt + Chainlink USD feed",
  };
}

function solanaNativeTransfer(tx) {
  const pre = Array.isArray(tx?.meta?.preBalances) ? tx.meta.preBalances : [];
  const post = Array.isArray(tx?.meta?.postBalances) ? tx.meta.postBalances : [];
  if (!pre.length || pre.length !== post.length) return null;
  const fee = Number(tx?.meta?.fee || 0);
  const delta = Number(pre[0] || 0) - Number(post[0] || 0) - fee;
  if (!Number.isFinite(delta)) return null;
  return Math.abs(delta) / 1e9;
}

function solanaAccountKeys(tx) {
  const keys = tx?.transaction?.message?.accountKeys;
  if (!Array.isArray(keys) || !keys.length) return { from: null, to: null };
  const first = keys[0];
  const second = keys[1];
  const from = typeof first === "string" ? first : first?.pubkey || null;
  const to = typeof second === "string" ? second : second?.pubkey || null;
  return { from, to };
}

export async function lookupSolanaTransaction(signature) {
  const tx = await solanaRpc(
    "getTransaction",
    [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }],
    { ttlMs: CACHE_TTLS.tx }
  );
  const status = solanaTxStatus(tx);
  const native = await readChainlinkUsd("SOL");
  const nativePriceUsd = native?.priceUsd ?? null;
  const feeLamports = tx?.meta?.fee != null ? Number(tx.meta.fee) : null;
  const feeNative = feeLamports == null ? null : feeLamports / 1e9;
  const accounts = solanaAccountKeys(tx);
  const transfers = [];
  const instructions = [
    ...(Array.isArray(tx?.transaction?.message?.instructions) ? tx.transaction.message.instructions : []),
    ...((Array.isArray(tx?.meta?.innerInstructions) ? tx.meta.innerInstructions : []).flatMap((row) => row.instructions || [])),
  ];
  for (const ix of instructions) {
    const parsed = ix?.parsed;
    if (!parsed || (parsed.type !== "transfer" && parsed.type !== "transferChecked")) continue;
    const info = parsed.info || {};
    if (!info.mint && parsed.type === "transfer" && info.lamports != null) continue;
    transfers.push({
      token: info.mint || null,
      from: info.source || info.authority || null,
      to: info.destination || null,
      rawAmount: String(info.amount ?? info.tokenAmount?.amount ?? ""),
    });
  }
  return {
    chain: "solana",
    hash: signature,
    found: Boolean(tx),
    status,
    blockNumber: null,
    slot: tx?.slot ?? null,
    from: accounts.from,
    to: accounts.to,
    nativeValue: tx ? round(solanaNativeTransfer(tx), 12) : null,
    nativeSymbol: "SOL",
    fee: {
      lamports: feeLamports,
      native: feeNative == null ? null : round(feeNative, 12),
      usd: feeNative == null || nativePriceUsd == null ? null : round(feeNative * nativePriceUsd, 6),
      nativeSymbol: "SOL",
    },
    transfers,
    source: "Solana JSON-RPC getTransaction + Chainlink USD feed",
  };
}
