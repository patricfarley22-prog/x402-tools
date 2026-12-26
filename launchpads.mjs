// Read-only launchpad and Uniswap v3/v4 hook inspection for Robinhood Chain and Ink.
// Uses public JSON-RPC eth_call / eth_getCode only. Never invents a launch origin
// when a free RPC cannot verify the factory, hook, or locker.

import { EVM_CHAINS, ZERO_ADDRESS, evmRpc, readV4Pool, v4PoolId } from "./onchain.mjs";

export const LAUNCHPAD_CHAINS = ["robinhood", "ink"];

export const SENTRY_V4 = Object.freeze({
  factory: "0xcf44b151aee1ef69677f24caded4d2d61b0d45bd",
});

export const SENTRY_V5 = Object.freeze({
  factory: "0x802ee2d4fd825075ca133d406214905033504314",
  poolManager: "0x6e4723a612831afb9f5b2a5ae22723c37aab9560",
  stateView: "0x9bf3f07e41e05d658248467760c745e278ef6211",
  vault: "0x2f89839ef8b4c930ac70f3faf9de37decfd1d4aa",
  hook: "0x09d861da2b4ae48910c1934b2d722428118965cc",
});

export const HOOKIT = Object.freeze({
  factories: [
    "0x8098ed381d8145682618eb2de779db0d06d4050a",
    "0xd05462d4824a7dc6c7a31f13d6babe84687461ce",
    "0xa770fdc230ac498563279d00d0519ece7b04f109",
    "0xbab638339a6793f8f7183bd70f7ab02ce825c01a",
    "0x30889b9cfd9adcdd1af95eba34efce855ed55a97",
  ],
  hooks: [
    "0xcc3481b6dbae518fb710447f8b0c6e67302f3fff",
    "0x86e981ace694567eddf6ea362fc826f0752dffff",
    "0xe6486ee5c2004d070443b29b5cf467213523fff",
    "0x3a1a3782808868ff2228b7a0248be416e19fbfff",
    "0x8c7bcd647cc0a0fc98bee8574d602be5bc9b7fff",
    "0xaac738f140d529bc0662bddd812964d843362088",
  ],
});

export const PONS = Object.freeze({
  v1Factories: [
    "0xf4fc0cd27fc8ecf17e55ee4c3f7201897df3eb75",
    "0xa5aab3f0c6eadf30ef1d3eb997108e976351feb",
    "0x0c37a24f5d23a486fa692d1500881d698b1f77a4",
  ],
  v1Lockers: [
    "0x10f2756e373bab14999fdc9177587d51d30a1cf5",
    "0x736d76699c26d0d966744cae304c000d471f7f35",
    "0x31ca5e101941a93a7dd6d0497928700625cf54b5",
  ],
  v2Factory: "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e",
  v2LegacyFactories: [
    "0x7e1eabd52ae29598e6483f72dcf1a70b14284db8",
    "0xd3c2280f23d813be8f9a6b5452753efff7799fd7",
  ],
  v2Hook: "0xe5e702641ea86f4ae6cc3cdaed2b886f976be044",
  v2Locker: "0x267444d099b10fb5ed7c3cc7b7c767adca574952",
  v3Factory: "0x134216de473810945cd63d6c874e7a5c42e64ced",
  v3Hook: "0xb496109611aafb4f4b3792fff19f7bc80e5d65cc",
  v3Locker: "0xa147624fd91da5586ed01506ddf598888e7a4631",
});

const SELECTORS = {
  poolKeyOf: "0x8652edf9",
  tokenOf: "0xbae667bc",
  lockedLiquidity: "0xf3288fe3",
  hookOf: "0xc8d5d871",
  tokenLaunchId: "0x2300f67b",
  poolKeyOfMarket: "0x32ee3919",
};

function lower(value) {
  return String(value || "").toLowerCase();
}

function pad32(hex) {
  return String(hex || "")
    .replace(/^0x/, "")
    .toLowerCase()
    .padStart(64, "0");
}

function decodeUint(data, index = 0) {
  const hex = String(data || "0x").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (!slice) return 0n;
  try {
    return BigInt("0x" + slice);
  } catch {
    return 0n;
  }
}

function decodeAddress(data, index = 0) {
  const hex = String(data || "0x").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (slice.length < 64) return ZERO_ADDRESS;
  return ("0x" + slice.slice(24, 64)).toLowerCase();
}

function hasCode(code) {
  const text = String(code || "").toLowerCase();
  return text.startsWith("0x") && text !== "0x" && text !== "0x0" && text.length > 4;
}

function emptyLaunchpad(note, status = "not_detected") {
  return {
    detected: false,
    name: null,
    version: null,
    venue: null,
    uniswap_v4_hook: null,
    lp_locked_via_launchpad: null,
    status,
    note: String(note || "No Pons, Sentry, or Hookit launchpad signal was verified."),
    poolKey: null,
  };
}

async function defaultRpc(chain, method, params) {
  return evmRpc(chain, method, params, { ttlMs: 60_000, timeoutMs: 4000 });
}

async function readCode(rpc, address) {
  try {
    return await rpc("eth_getCode", [address, "latest"]);
  } catch {
    return null;
  }
}

async function tryCall(rpc, to, data) {
  try {
    const result = await rpc("eth_call", [{ to, data }, "latest"]);
    if (!result || result === "0x") return null;
    return result;
  } catch {
    return null;
  }
}

function decodePoolKey(data) {
  if (!data || data === "0x") return null;
  const currency0 = decodeAddress(data, 0);
  const currency1 = decodeAddress(data, 1);
  const fee = Number(decodeUint(data, 2));
  const tickRaw = decodeUint(data, 3);
  const tickSpacing = Number(tickRaw > 2n ** 255n - 1n ? tickRaw - 2n ** 256n : tickRaw);
  const hooks = decodeAddress(data, 4);
  if (!currency1 || currency1 === ZERO_ADDRESS) return null;
  return {
    currency0,
    currency1,
    fee: Number.isFinite(fee) ? fee : 0,
    tickSpacing: Number.isFinite(tickSpacing) ? tickSpacing : 0,
    hooks,
    poolId: v4PoolId({ currency0, currency1, fee, tickSpacing, hooks }),
  };
}

async function inspectSentry(rpc, token) {
  const [factoryCode, hookCode, vaultCode, stateCode] = await Promise.all([
    readCode(rpc, SENTRY_V5.factory),
    readCode(rpc, SENTRY_V5.hook),
    readCode(rpc, SENTRY_V5.vault),
    readCode(rpc, SENTRY_V5.stateView),
  ]);
  if (factoryCode == null && hookCode == null && vaultCode == null) {
    return { rpcFailed: true };
  }
  if (![factoryCode, hookCode, vaultCode, stateCode].some(hasCode)) {
    return { detected: false };
  }

  const poolKeyRaw = await tryCall(rpc, SENTRY_V5.factory, SELECTORS.poolKeyOf + pad32(token));
  const poolKey = decodePoolKey(poolKeyRaw);
  let hookToken = null;
  if (poolKey?.poolId) {
    const tokenRaw = await tryCall(rpc, SENTRY_V5.hook, SELECTORS.tokenOf + pad32(poolKey.poolId));
    hookToken = tokenRaw ? decodeAddress(tokenRaw, 0) : null;
  }
  const lockedRaw = await tryCall(rpc, SENTRY_V5.vault, SELECTORS.lockedLiquidity + pad32(token));
  const lockedLiquidity = lockedRaw ? decodeUint(lockedRaw, 0) : null;
  const hookMatch = poolKey?.hooks === SENTRY_V5.hook;
  const tokenMatch = hookToken && hookToken === token;
  const detected = Boolean(poolKey && (hookMatch || tokenMatch));
  if (!detected) return { detected: false };

  let lpLocked = null;
  if (lockedLiquidity != null) lpLocked = lockedLiquidity > 0n;
  else if (lockedRaw == null && vaultCode && hasCode(vaultCode)) lpLocked = null;

  return {
    detected: true,
    name: "sentry",
    version: "v5",
    venue: "calamari-v4",
    uniswap_v4_hook: true,
    lp_locked_via_launchpad: lpLocked,
    status: "checked",
    note:
      lpLocked === true
        ? "Sentry V5 factory poolKeyOf matched this token and the LP vault lockedLiquidity is greater than zero."
        : lpLocked === false
          ? "Sentry V5 factory poolKeyOf matched this token. LP vault lockedLiquidity is zero."
          : "Sentry V5 factory poolKeyOf matched this token. LP vault lockedLiquidity could not be read.",
    poolKey,
    stateView: SENTRY_V5.stateView,
  };
}

async function inspectSentryV4(rpc, token) {
  const code = await readCode(rpc, SENTRY_V4.factory);
  if (!hasCode(code)) return { detected: false };
  const poolKeyRaw = await tryCall(rpc, SENTRY_V4.factory, SELECTORS.poolKeyOf + pad32(token));
  const poolKey = decodePoolKey(poolKeyRaw);
  if (!poolKey) return { detected: false };
  return {
    detected: true,
    name: "sentry",
    version: "v4",
    venue: "uniswap-v4",
    uniswap_v4_hook: Boolean(poolKey.hooks && poolKey.hooks !== ZERO_ADDRESS),
    lp_locked_via_launchpad: null,
    status: "checked",
    note: "Sentry V4 factory poolKeyOf matched this token. LP vault lock was not independently verified on this read.",
    poolKey,
  };
}

async function inspectHookit(rpc, token) {
  let sawFactory = false;
  let rpcFailed = true;
  for (const factory of HOOKIT.factories) {
    const code = await readCode(rpc, factory);
    if (code != null) rpcFailed = false;
    if (!hasCode(code)) continue;
    sawFactory = true;
    const launchRaw = await tryCall(rpc, factory, SELECTORS.tokenLaunchId + pad32(token));
    if (!launchRaw) continue;
    const launchId = decodeUint(launchRaw, 0);
    if (launchId <= 0n) continue;
    const keyRaw = await tryCall(
      rpc,
      factory,
      SELECTORS.poolKeyOfMarket + pad32(launchId.toString(16)) + pad32("0")
    );
    const poolKey = decodePoolKey(keyRaw);
    const hook = poolKey?.hooks || null;
    const knownHook = hook && HOOKIT.hooks.includes(hook);
    return {
      detected: true,
      name: "hookit",
      version: "v3",
      venue: "uniswap-v4",
      uniswap_v4_hook: hook ? hook !== ZERO_ADDRESS : true,
      lp_locked_via_launchpad: null,
      status: "checked",
      note: knownHook
        ? `Hookit factory tokenLaunchId returned ${launchId.toString()} and poolKeyOfMarket hooks matched a documented MasterLaunchHook or GraduatedFeeHook.`
        : `Hookit factory tokenLaunchId returned ${launchId.toString()}. LP lock via the launchpad was not independently verified.`,
      poolKey,
    };
  }

  const tokenCode = await readCode(rpc, token);
  if (tokenCode != null) rpcFailed = false;
  const bytecode = String(tokenCode || "").toLowerCase();
  const hookHit = HOOKIT.hooks.find((hook) => bytecode.includes(hook.slice(2)));
  if (hookHit) {
    return {
      detected: true,
      name: "hookit",
      version: "v3",
      venue: "uniswap-v4",
      uniswap_v4_hook: true,
      lp_locked_via_launchpad: null,
      status: "checked",
      note: "Token bytecode contains a documented Hookit MasterLaunchHook or GraduatedFeeHook address. LP lock was not independently verified.",
      poolKey: null,
    };
  }

  if (rpcFailed && !sawFactory) return { rpcFailed: true };
  return { detected: false };
}

async function inspectPons(rpc, token, deployer) {
  let rpcFailed = true;
  const deployerKey = lower(deployer);

  const v3Code = await readCode(rpc, PONS.v3Factory);
  if (v3Code != null) rpcFailed = false;
  if (hasCode(v3Code)) {
    const hookRaw = await tryCall(rpc, PONS.v3Factory, SELECTORS.hookOf + pad32(token));
    const hook = hookRaw ? decodeAddress(hookRaw, 0) : ZERO_ADDRESS;
    if (hook && hook !== ZERO_ADDRESS) {
      return {
        detected: true,
        name: "pons",
        version: "v3",
        venue: "uniswap-v4",
        uniswap_v4_hook: true,
        lp_locked_via_launchpad: null,
        status: "checked",
        note: `Pons V3 factory hookOf returned ${hook}. Launch locker hold was not independently verified on this read.`,
        poolKey: {
          currency0: ZERO_ADDRESS,
          currency1: token,
          fee: 0,
          tickSpacing: 60,
          hooks: hook,
          poolId: v4PoolId({
            currency0: ZERO_ADDRESS,
            currency1: token,
            fee: 0,
            tickSpacing: 60,
            hooks: hook,
          }),
        },
      };
    }
  }

  const v2Factories = [PONS.v2Factory, ...(PONS.v2LegacyFactories || [])];
  for (const factory of v2Factories) {
  const v2Code = await readCode(rpc, factory);
  if (v2Code != null) rpcFailed = false;
  if (hasCode(v2Code)) {
    const hookRaw = await tryCall(rpc, factory, SELECTORS.hookOf + pad32(token));
    const hook = hookRaw ? decodeAddress(hookRaw, 0) : ZERO_ADDRESS;
    if ((hook && hook !== ZERO_ADDRESS) || deployerKey === factory) {
      return {
        detected: true,
        name: "pons",
        version: "v2",
        venue: hook && hook !== ZERO_ADDRESS ? "uniswap-v4" : "bonding-curve",
        uniswap_v4_hook: Boolean(hook && hook !== ZERO_ADDRESS),
        lp_locked_via_launchpad: null,
        status: "checked",
        note:
          hook && hook !== ZERO_ADDRESS
            ? `Pons V2 factory hookOf returned ${hook}. Graduation locker hold was not independently verified on this read.`
            : "Token deployer matches the documented Pons V2 launch factory. Uniswap v4 hook and locker status were not fully verified.",
        poolKey:
          hook && hook !== ZERO_ADDRESS
            ? {
                currency0: ZERO_ADDRESS,
                currency1: token,
                fee: 0,
                tickSpacing: 60,
                hooks: hook,
                poolId: v4PoolId({
                  currency0: ZERO_ADDRESS,
                  currency1: token,
                  fee: 0,
                  tickSpacing: 60,
                  hooks: hook,
                }),
              }
            : null,
      };
    }
  }
  }

  for (const factory of PONS.v1Factories) {
    const code = await readCode(rpc, factory);
    if (code != null) rpcFailed = false;
    if (deployerKey && deployerKey === factory) {
      return {
        detected: true,
        name: "pons",
        version: "v1",
        venue: "uniswap-v3",
        uniswap_v4_hook: false,
        lp_locked_via_launchpad: null,
        status: "checked",
        note: "Token deployer matches a documented Pons V1 factory. V1 tokens trade in a locked Uniswap v3 pool; locker hold was not independently verified on this read.",
        poolKey: null,
      };
    }
  }

  const tokenCode = await readCode(rpc, token);
  if (tokenCode != null) rpcFailed = false;
  const bytecode = String(tokenCode || "").toLowerCase();
  if (bytecode.includes(PONS.v3Hook.slice(2)) || bytecode.includes(PONS.v2Hook.slice(2))) {
    const version = bytecode.includes(PONS.v3Hook.slice(2)) ? "v3" : "v2";
    return {
      detected: true,
      name: "pons",
      version,
      venue: "uniswap-v4",
      uniswap_v4_hook: true,
      lp_locked_via_launchpad: null,
      status: "checked",
      note: `Token bytecode contains the documented Pons ${version} PonsV2MemeHook address. Locker hold was not independently verified.`,
      poolKey: null,
    };
  }

  if (rpcFailed) return { rpcFailed: true };
  return { detected: false };
}

export async function inspectLaunchpad({ chain, address, deployer = null, rpcCall } = {}) {
  const chainKey = String(chain || "").trim().toLowerCase();
  const token = lower(address);
  if (!LAUNCHPAD_CHAINS.includes(chainKey)) {
    return emptyLaunchpad("Launchpad inspection runs on robinhood and ink only.");
  }
  if (!EVM_CHAINS[chainKey] || !/^0x[a-f0-9]{40}$/.test(token)) {
    return emptyLaunchpad("Launchpad inspection needs a 0x token address on robinhood or ink.", "insufficient_data");
  }

  const rpc =
    typeof rpcCall === "function"
      ? rpcCall
      : (method, params) => defaultRpc(chainKey, method, params);

  try {
    if (chainKey === "ink") {
      const sentry = await inspectSentry(rpc, token);
      if (!sentry?.detected) {
        const sentryV4 = await inspectSentryV4(rpc, token);
        if (sentryV4?.detected) return sentryV4;
      }
      if (sentry?.detected) {
        if (sentry.poolKey) {
          const pool = await readV4Pool(chainKey, sentry.poolKey, { stateView: sentry.stateView }).catch(() => null);
          if (pool) sentry.pool = pool;
        }
        const { pool, stateView, ...rest } = sentry;
        return rest;
      }
      const hookit = await inspectHookit(rpc, token);
      if (hookit?.detected) return hookit;
      if (sentry?.rpcFailed && hookit?.rpcFailed) {
        return emptyLaunchpad(
          "Public RPC could not read Sentry or Hookit factory bytecode, so launchpad origin was not checked.",
          "insufficient_data"
        );
      }
      return emptyLaunchpad("No Sentry V5 or Hookit factory/hook signal was verified for this token.");
    }

    const pons = await inspectPons(rpc, token, deployer);
    if (pons?.detected) return pons;
    if (pons?.rpcFailed) {
      return emptyLaunchpad(
        "Public RPC could not read Pons factory bytecode, so launchpad origin was not checked.",
        "insufficient_data"
      );
    }
    return emptyLaunchpad("No Pons V1, V2, or V3 factory/hook/deployer signal was verified for this token.");
  } catch (err) {
    return emptyLaunchpad(
      `Launchpad inspection was not checked: ${String(err?.message || err)}.`,
      "insufficient_data"
    );
  }
}

export function launchpadPublicFields(launchpad) {
  const src = launchpad && typeof launchpad === "object" ? launchpad : emptyLaunchpad();
  return {
    detected: Boolean(src.detected),
    name: src.name || null,
    version: src.version || null,
    venue: src.venue || null,
    uniswap_v4_hook: typeof src.uniswap_v4_hook === "boolean" ? src.uniswap_v4_hook : null,
    lp_locked_via_launchpad: typeof src.lp_locked_via_launchpad === "boolean" ? src.lp_locked_via_launchpad : null,
    status: src.status || "not_detected",
    note: String(src.note || ""),
  };
}
