// Read-only EVM buy/sell simulation against a discovered DEX pool.
// Uses public JSON-RPC only: eth_simulateV1, then eth_call with state overrides.
// Never signs, never broadcasts, and never guesses when a check cannot run.

import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { CACHE_TTLS, cachedJson } from "./cache.mjs";
import { chargeBatchRpcIfNetwork } from "./batch-budget.mjs";
import { EVM_CHAINS, chainRpcUrls, findTokenPools } from "./onchain.mjs";

export const SIM_CALLER = "0x000000000000000000000000000000000000a11c";
export const SIM_HELPER = "0x00000000000000000000000000000000000051aa";
export const SIM_AMOUNT_WEI = 10n ** 16n; // 0.01 native
const SIM_BALANCE_WEI = 10n ** 18n;
const CALL_GAS = "0x2dc6c0";
const DEFAULT_TIMEOUT_MS = 5500;
const DEADLINE = 2n ** 32n - 1n;

const ROUTERS = {
  base: {
    v2: { "uniswap-v2": "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24" },
    v3: { "uniswap-v3": "0x2626664c2603336e57b271c5c0b26f421741e481" },
    quoter: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
  },
  ethereum: {
    v2: { "uniswap-v2": "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D" },
    v3: { "uniswap-v3": "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45" },
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  },
  bsc: {
    v2: { "pancakeswap-v2": "0x10ED43C718714eb63d5aA57B78B54704E256024E" },
    v3: { "pancakeswap-v3": "0x1b81D678ffb9C0263b24A97847620C99d213eB14" },
    quoter: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
  },
  arbitrum: {
    v2: {},
    v3: { "uniswap-v3": "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45" },
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  },
  polygon: {
    v2: {},
    v3: { "uniswap-v3": "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45" },
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  },
  robinhood: {
    v2: {},
    v3: { "uniswap-v3": "0xcaf681a66d020601342297493863e78c959e5cb2" },
    quoter: "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7",
  },
  ink: {
    v2: {},
    v3: { "uniswap-v3": "0x177778f19e89dd1012bdbe603f144088a95c4b53" },
    quoter: "0x96b572d2d880cf2fa2563651bd23ade6f5516652",
  },
};

const HELPER_ABI = parseAbi([
  "function simulateV2(address router, address token, address quote, address weth, uint256 deadline) payable returns (bool canBuy, bool canSell, uint256 bought, uint256 expectedBuy, uint256 soldQuote, uint256 expectedSell, uint256 buyGas, uint256 sellGas)",
  "function simulateV3(address router, address token, address quote, address weth, uint24 fee) payable returns (bool canBuy, bool canSell, uint256 bought, uint256 expectedBuy, uint256 soldQuote, uint256 expectedSell, uint256 buyGas, uint256 sellGas)",
  "function simulateWrapped(address weth) payable returns (bool, bool, uint256, uint256, uint256, uint256, uint256, uint256)",
]);

const QUOTER_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

const HELPER_CODE =
  "0x608060405260033611610019575b3615610017575f80fd5b005b5f5f3560e01c80632e5f95631461024d578063ba3c3e7c146100c75763d3d7af4614610045575061000d565b60a03660031901126100c4576100c061008161005f610297565b6100676102ad565b61006f6102c3565b6100776102d9565b9160843593610adf565b6040805198151589529615156020890152958701949094526060860192909252608085015260a084015260c083015260e0820152908190610100820190565b0390f35b80fd5b506020366003190112610214576100dc610297565b905a6001600160a01b0390921691823b1561021457604051630d0e30db60e41b81525f8160048134885af180156102425761022b575b5061011e905a9061039f565b6040516370a0823160e01b815230600482015290602082602481875afa9182156102205783926101e8575b505a93803b156101e457838091602460405180948193632e1a7d4d60e01b83528860048401525af180156101d9576101c0575b5061018b610100945a9061039f565b91604051935080151584526001602085015260408401523460608401523460808401523460a084015260c083015260e0820152f35b6101cb84809261031f565b6101d5575f61017c565b8280fd5b6040513d86823e3d90fd5b8380fd5b9091506020813d602011610218575b816102046020938361031f565b810103126102145751905f610149565b5f80fd5b3d91506101f7565b6040513d85823e3d90fd5b6102389192505f9061031f565b5f9061011e610112565b6040513d5f823e3d90fd5b60a036600319011261021457610261610297565b6102696102ad565b906102726102c3565b61027a6102d9565b6084359162ffffff83168303610214576100c094610081946103c0565b600435906001600160a01b038216820361021457565b602435906001600160a01b038216820361021457565b604435906001600160a01b038216820361021457565b606435906001600160a01b038216820361021457565b60e0810190811067ffffffffffffffff82111761030b57604052565b634e487b7160e01b5f52604160045260245ffd5b90601f8019910116810190811067ffffffffffffffff82111761030b57604052565b81516001600160a01b03908116825260208084015182169083015260408084015162ffffff16908301526060808401518216908301526080808401519083015260a0808401519083015260c092830151169181019190915260e00190565b919082039182116103ac57565b634e487b7160e01b5f52601160045260245ffd5b5f9594929391929091869081906001600160a01b03811690813b1561021457604051630d0e30db60e41b81525f8160048134875af1801561024257610999575b5061040c348783610fc6565b6001600160a01b03881697909134918b828b03610814575b5050875a998c61049d602060018060a01b038c169762ffffff6040519161044a836102ef565b60018060a01b03169687835260018060a01b03169c8d84840152169788604083015230606083015260808201528360a08201528360c0820152604051809381926304e45aaf60e01b835260048301610341565b0381858b5af18092506107e5575b506104d357505050505050505050506104c5905a9061039f565b828092819282809281929190565b909192939597996104ea909c9597999c5a9061039f565b95604051996370a0823160e01b8b523060048c015260208b602481845afa9a8b156107da57879b6107a6575b508a9b8b15159e8f1561078e57916105378e60209361058498979695610fc6565b5a9760405191610546836102ef565b8252858383015260408201523060608201528d60808201528860a08201528860c0820152604051809681926304e45aaf60e01b835260048301610341565b03818a855af187948161075a575b506105ab5750505050506105a7905a9061039f565b9096565b92985094929a936105bf9197505a9061039f565b60019a889791959181146106ea576040516370a0823160e01b815230600482015290602082602481865afa9182156106df5790859493929185926106a2575b5091602093916106569360405192610615846102ef565b835285830152610bb8604083015230606083015260808201528460a08201528460c08201526040519586809481936304e45aaf60e01b835260048301610341565b03925af190918161066e575b5061066a5750565b9450565b9091506020813d60201161069a575b8161068a6020938361031f565b810103126102145751905f610662565b3d915061067d565b9294509290506020823d6020116106d7575b816106c16020938361031f565b81010312610214579051849391926106566105fe565b3d91506106b4565b6040513d87823e3d90fd5b905060249293975060209150604051928380926370a0823160e01b82523060048301525afa91821561074e579161071f575093565b90506020813d602011610746575b8161073a6020938361031f565b81010312610214575193565b3d915061072d565b604051903d90823e3d90fd5b9094506020813d602011610786575b816107766020938361031f565b810103126102145751935f610592565b3d9150610769565b50969d508d9c8d9a508a995089975095505050505050565b909a506020813d6020116107d2575b816107c26020938361031f565b810103126102145751995f610516565b3d91506107b5565b6040513d89823e3d90fd5b6020813d60201161080c575b816107fe6020938361031f565b8101031261021457516104ab565b3d91506107f1565b60405191945091926001600160a01b0389169161087990602090610837816102ef565b8681528d828201526101f460408201523060608201523460808201528560a08201528560c0820152604051809381926304e45aaf60e01b835260048301610341565b038187875af1849181610962575b5061095257506020916108e491604051906108a1826102ef565b8682528d85830152610bb8604083015230606083015260808201528460a08201528460c08201526040519485809481936304e45aaf60e01b835260048301610341565b03925af18b918161091e575b5061090b575050505050505050508180918180918180918190565b90610917828885610fc6565b5f8b610424565b9091506020813d60201161094a575b8161093a6020938361031f565b810103126102145751905f6108f0565b3d915061092d565b9250505090610917828885610fc6565b945090506020843d602011610991575b8161097f6020938361031f565b81010312610214578d9351905f610887565b3d9150610972565b6109a6919a505f9061031f565b5f985f610400565b6020818303126102145780519067ffffffffffffffff821161021457019080601f830112156102145781519167ffffffffffffffff831161030b578260051b906020820193610a00604051958661031f565b845260208085019282010192831161021457602001905b828210610a245750505090565b8151815260209182019101610a17565b90602080835192838152019201905f5b818110610a515750505090565b82516001600160a01b0316845260209384019390920191600101610a44565b604090610a87939281528160208201520190610a34565b90565b805115610a975760200190565b634e487b7160e01b5f52603260045260245ffd5b805160011015610a975760400190565b805160021015610a975760600190565b8051821015610a975760209160051b010190565b5f9485946001600160a01b0390811694929392168085148015938793849392908187610f7f575b15610f3a5760405198610b1a60608b61031f565b60028a5260403660208c0137610b3a8a82610b3482610a8a565b52610aab565b6001600160a01b03851690525b60405163d06ca61f60e01b81526001600160a01b038a1694905f8180610b718f3460048401610a70565b0381895afa5f9181610f1e575b50610efd575b505a9a853b15610214575f610bbb916040518093819263b6f9de9560e01b8352846004840152608060248401526084830190610a34565b3060448301528760648301520381348a5af19081610ee8575b50610bfd5750505050505050505050610bee905a9061039f565b91928392839291839182918290565b909192939496989c9b95979a99610c15905a9061039f565b6040516370a0823160e01b81523060048201529b90979060208d6024816001600160a01b0387165afa9c8d15610edd57889d610ea9575b508c15159e8f1561078e578d610c629185610fc6565b879590610ea1575b15610e595750604051610c7e60608261031f565b60028152604036602083013780945f14610e3457610ca09192610b3482610a8a565b6001600160a01b0390911690525b60405163d06ca61f60e01b8152848180610ccc868e60048401610a70565b0381875afa859181610e10575b50610dda575b505a92803b15610dd65784809281928c604051958680948193635c11d79560e01b8352600483015282602483015260a06044830152610d2160a483018b610a34565b90306064840152608483015203925af19182610dc1575b5050610d4a57506105a7905a9061039f565b979450610d58905a9061039f565b9060019780515f198101908111610dad576024916020916001600160a01b0391610d829190610acb565b5116604051928380926370a0823160e01b82523060048301525afa91821561074e579161071f575093565b634e487b7160e01b83526011600452602483fd5b81610dcb9161031f565b6101e457835f610d38565b8480fd5b80519196505f198201918211610dfc5790610df491610acb565b51945f610cdf565b634e487b7160e01b85526011600452602485fd5b610e2d9192503d8088833e610e25818361031f565b8101906109ae565b905f610cd9565b610e5391610e4182610a8a565b6001600160a01b039091169052610aab565b52610cae565b610e5391945060405190610e6e60808361031f565b6003825260603660208401378195610e8583610a8a565b6001600160a01b039091169052610e9b82610aab565b52610abb565b508015610c6a565b909c506020813d602011610ed5575b81610ec56020938361031f565b8101031261021457519b5f610c4c565b3d9150610eb8565b6040513d8a823e3d90fd5b610ef5919e505f9061031f565b5f9c5f610bd4565b80919c50515f1981019081116103ac57610f1691610acb565b519a5f610b84565b610f339192503d805f833e610e25818361031f565b905f610b7e565b60405198610f4960808b61031f565b60038a5260603660208c0137610f6e8a82610f6382610a8a565b5286610e9b82610aab565b6001600160a01b0385169052610b47565b508315610b06565b3d15610fc1573d9067ffffffffffffffff821161030b5760405191610fb6601f8201601f19166020018461031f565b82523d5f602084013e565b606090565b5f9291838093818060405194602086019063095ea7b360e01b825260018060a01b0316958660248201528260448201526044815261100560648261031f565b519082885af150611014610f87565b5060405190602082019363095ea7b360e01b8552602483015260448201526044815261104160648261031f565b51925af161104d610f87565b501561105557565b60405162461bcd60e51b815260206004820152600e60248201526d185c1c1c9bdd994819985a5b195960921b6044820152606490fdfea2646970667358221220ce9a2d0c32debf5b9adb94d4ea1bb4e229feca9e4720e370a2a10a438ccff23f64736f6c63430009000033";

function lower(value) {
  return String(value || "").toLowerCase();
}

function pad32(hex) {
  return String(hex || "").replace(/^0x/, "").toLowerCase().padStart(64, "0");
}

function decodeUint(data, index = 0) {
  const hex = String(data || "0x").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (!slice) return 0n;
  return BigInt("0x" + slice);
}

function decodeAddress(data) {
  const hex = String(data || "0x").replace(/^0x/, "");
  if (hex.length < 64) return null;
  return ("0x" + hex.slice(24, 64)).toLowerCase();
}

function hexToBigInt(value) {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
  const text = String(value ?? "0x0");
  if (!text || text === "0x") return 0n;
  return BigInt(text);
}

function hexToNumber(value) {
  try {
    const n = Number(hexToBigInt(value));
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function callSucceeded(call) {
  if (!call || call.error) return false;
  return call.status === "0x1" || call.status === 1 || call.status === "0x01" || call.status === true;
}

export function taxPercent(expected, actual) {
  const exp = typeof expected === "bigint" ? expected : hexToBigInt(expected ?? 0);
  const act = typeof actual === "bigint" ? actual : hexToBigInt(actual ?? 0);
  if (exp <= 0n) return null;
  if (act >= exp) return 0;
  const hundredths = ((exp - act) * 10000n) / exp;
  const pct = Number(hundredths) / 100;
  if (!Number.isFinite(pct)) return null;
  return Math.max(0, Math.min(100, Math.round(pct * 100) / 100));
}

export function notCheckedSimulation(note, pool = null) {
  return {
    status: "not_checked",
    method: "none",
    pool: pool || null,
    can_buy: "not_checked",
    can_sell: "not_checked",
    buy_tax: "not_checked",
    sell_tax: "not_checked",
    buy_gas: "not_checked",
    sell_gas: "not_checked",
    note: String(note || "Buy/sell simulation was not checked."),
  };
}

function checkedResult({ method, pool, canBuy, canSell, buyTax, sellTax, buyGas, sellGas, note }) {
  return {
    status: "checked",
    method,
    pool: pool || null,
    can_buy: canBuy,
    can_sell: canSell,
    buy_tax: buyTax == null ? "not_checked" : buyTax,
    sell_tax: sellTax == null ? "not_checked" : sellTax,
    buy_gas: buyGas == null ? "not_checked" : buyGas,
    sell_gas: sellGas == null ? "not_checked" : sellGas,
    note,
  };
}

function isUnsupportedError(err) {
  const text = String(err?.message || err || "").toLowerCase();
  const code = err?.code;
  return (
    code === -32601 ||
    text.includes("method not found") ||
    text.includes("not supported") ||
    text.includes("does not exist") ||
    text.includes("-32601") ||
    text.includes("unknown method") ||
    text.includes("unsupported")
  );
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function postRpc(url, method, params, timeoutMs, chain) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const key = `rpc:${url}:${method}:${body}`;
  if (chain) chargeBatchRpcIfNetwork(chain, key, CACHE_TTLS.gas);
  const data = await cachedJson(url, {
    method: "POST",
    body,
    timeoutMs,
    ttlMs: CACHE_TTLS.gas,
    headers: { "content-type": "application/json" },
    key,
  });
  if (data?.error) {
    const err = new Error(data.error.message || "RPC error");
    err.code = data.error.code;
    throw err;
  }
  return data.result;
}

export function createChainRpc(chain, { timeoutMs = 4000 } = {}) {
  const cfg = EVM_CHAINS[chain];
  if (!cfg) {
    return async () => {
      throw new Error(`Unknown EVM chain ${chain}`);
    };
  }
  const urls = chainRpcUrls(chain);
  if (!urls.length) {
    return async () => {
      throw new Error(`No public RPC configured for ${chain}`);
    };
  }
  return async (method, params) => {
    const hedgeMs = 450;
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
        if (startedCount < urls.length) {
          startNext();
          return;
        }
        if (failures >= urls.length) {
          settled = true;
          clearTimers();
          reject(lastError || new Error("Public RPC unavailable"));
        }
      };
      const startNext = () => {
        if (settled || startedCount >= urls.length) return;
        const url = urls[startedCount];
        startedCount += 1;
        postRpc(url, method, params, timeoutMs, chain).then(succeed).catch(failOne);
      };
      startNext();
      for (let i = 1; i < urls.length; i += 1) {
        timers.push(setTimeout(() => startNext(), hedgeMs * i));
      }
    });
  };
}

function encodeBalanceOf(holder) {
  return "0x70a08231" + pad32(holder);
}

function encodeApprove(spender) {
  return "0x095ea7b3" + pad32(spender) + "f".repeat(64);
}

function encodeGetAmountsOut(amountIn, path) {
  return (
    "0xd06ca61f" +
    pad32(amountIn.toString(16)) +
    pad32("40") +
    pad32(path.length.toString(16)) +
    path.map((addr) => pad32(addr)).join("")
  );
}

function encodeBuyV2(path, to) {
  return (
    "0xb6f9de95" +
    pad32("0") +
    pad32("80") +
    pad32(to) +
    pad32(DEADLINE.toString(16)) +
    pad32(path.length.toString(16)) +
    path.map((addr) => pad32(addr)).join("")
  );
}

function encodeSellV2(amountIn, path, to) {
  return (
    "0x5c11d795" +
    pad32(amountIn.toString(16)) +
    pad32("0") +
    pad32("a0") +
    pad32(to) +
    pad32(DEADLINE.toString(16)) +
    pad32(path.length.toString(16)) +
    path.map((addr) => pad32(addr)).join("")
  );
}

function tradePaths(weth, quote, token) {
  const w = lower(weth);
  const q = lower(quote || weth);
  const t = lower(token);
  if (!q || q === w) return { buy: [w, t], sell: [t, w] };
  return { buy: [w, q, t], sell: [t, q, w] };
}

function resolveRouter(chain, pool) {
  const table = ROUTERS[chain];
  if (!table) return null;
  const dexId = String(pool?.dexId || "");
  const kind =
    pool?.kind === "v3" || dexId.includes("v3")
      ? "v3"
      : pool?.kind === "v2" || dexId.includes("v2")
        ? "v2"
        : table.v2[dexId]
          ? "v2"
          : table.v3[dexId]
            ? "v3"
            : null;
  if (kind === "v3") return { kind: "v3", address: table.v3[dexId] || Object.values(table.v3)[0] || null, quoter: table.quoter };
  if (kind === "v2") return { kind: "v2", address: table.v2[dexId] || Object.values(table.v2)[0] || null };
  return null;
}

async function ethCall(rpcCall, to, data) {
  return rpcCall("eth_call", [{ to, data }, "latest"]);
}

async function readPoolMeta(rpcCall, pool, token) {
  const pair = lower(pool.pairAddress || pool.address);
  let token0 = lower(pool.token0 || pool.baseToken?.address);
  let token1 = lower(pool.token1 || pool.quoteToken?.address);
  if (!token0) token0 = decodeAddress(await ethCall(rpcCall, pair, "0x0dfe1681"));
  if (!token1) token1 = decodeAddress(await ethCall(rpcCall, pair, "0xd21220a7"));
  let kind = pool.kind;
  if (!kind) {
    try {
      await ethCall(rpcCall, pair, "0x0902f1ac");
      kind = "v2";
    } catch {
      kind = "v3";
    }
  }
  let fee = pool.fee != null ? Number(pool.fee) : null;
  if (kind === "v3" && !fee) {
    try {
      fee = Number(decodeUint(await ethCall(rpcCall, pair, "0xddca3f43"), 0));
    } catch {
      fee = 3000;
    }
  }
  const queried = lower(token);
  const quote = token0 === queried ? token1 : token0;
  return { pairAddress: pair, dexId: pool.dexId || null, kind, token0, token1, quote, fee };
}

async function pickPool(chain, address, pool, rpcCall) {
  if (pool && (pool.pairAddress || pool.address)) return readPoolMeta(rpcCall, pool, address);
  const pools = await findTokenPools(chain, address);
  for (const candidate of pools) {
    if (resolveRouter(chain, candidate)?.address) return readPoolMeta(rpcCall, candidate, address);
  }
  return null;
}

async function getAmountsOut(rpcCall, router, amountIn, path) {
  const raw = await ethCall(rpcCall, router, encodeGetAmountsOut(amountIn, path));
  const hex = String(raw || "0x").replace(/^0x/, "");
  if (hex.length < 192) return decodeUint(raw, 1);
  const count = Number(decodeUint("0x" + hex.slice(64, 128), 0) || 0n);
  return decodeUint("0x" + hex, 2 + Math.max(count, 1) - 1);
}

async function quoteV3(rpcCall, quoter, tokenIn, tokenOut, amountIn, fee) {
  if (!quoter || !amountIn) return null;
  const data = encodeFunctionData({
    abi: QUOTER_ABI,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn, tokenOut, amountIn, fee: Number(fee), sqrtPriceLimitX96: 0n }],
  });
  return decodeUint(await ethCall(rpcCall, quoter, data), 0);
}

function parseSimulateCalls(result) {
  const block = Array.isArray(result) ? result[0] : result;
  if (!Array.isArray(block?.calls) || !block.calls.length) throw new Error("eth_simulateV1 returned no calls");
  return block.calls;
}

function fundedOverrides(includeHelper = false) {
  const overrides = { [SIM_CALLER]: { balance: "0x" + SIM_BALANCE_WEI.toString(16) } };
  if (includeHelper) overrides[SIM_HELPER] = { code: HELPER_CODE, balance: "0x0" };
  return overrides;
}

async function simulateCalls(rpcCall, calls) {
  const result = await rpcCall("eth_simulateV1", [
    {
      blockStateCalls: [{ stateOverrides: fundedOverrides(false), calls }],
      validation: false,
      traceTransfers: true,
    },
    "latest",
  ]);
  return parseSimulateCalls(result);
}

function decodeHelper(functionName, data) {
  return decodeFunctionResult({ abi: HELPER_ABI, functionName, data });
}

async function callHelper(rpcCall, method, data) {
  const tx = {
    from: SIM_CALLER,
    to: SIM_HELPER,
    data,
    value: "0x" + SIM_AMOUNT_WEI.toString(16),
    gas: CALL_GAS,
  };
  if (method === "eth_simulateV1") {
    const calls = parseSimulateCalls(
      await rpcCall("eth_simulateV1", [
        {
          blockStateCalls: [{ stateOverrides: fundedOverrides(true), calls: [tx] }],
          validation: false,
          traceTransfers: true,
        },
        "latest",
      ])
    );
    if (!callSucceeded(calls[0])) throw new Error(calls[0]?.error?.message || "helper simulation reverted");
    return calls[0].returnData;
  }
  return rpcCall("eth_call", [tx, "latest", fundedOverrides(true)]);
}

async function expectedV3Buy(rpcCall, quoter, weth, quote, token, fee) {
  if (lower(quote) === lower(weth)) return quoteV3(rpcCall, quoter, weth, token, SIM_AMOUNT_WEI, fee);
  let quoteOut = null;
  for (const hopFee of [500, 3000, 10000]) {
    try {
      quoteOut = await quoteV3(rpcCall, quoter, weth, quote, SIM_AMOUNT_WEI, hopFee);
      if (quoteOut > 0n) break;
    } catch {
      quoteOut = null;
    }
  }
  if (!quoteOut) return null;
  return quoteV3(rpcCall, quoter, quote, token, quoteOut, fee);
}

async function expectedV3Sell(rpcCall, quoter, weth, quote, token, amountIn, fee) {
  const outToken = lower(quote) === lower(weth) ? weth : quote;
  const first = await quoteV3(rpcCall, quoter, token, outToken, amountIn, fee);
  if (lower(quote) === lower(weth) || !first) return first;
  for (const hopFee of [500, 3000, 10000]) {
    try {
      const out = await quoteV3(rpcCall, quoter, quote, weth, first, hopFee);
      if (out > 0n) return out;
    } catch {
      // try the next hop fee
    }
  }
  return first;
}

function helperOutcome({ method, pool, decoded, expectedBuy, expectedSell, v3 }) {
  const canBuy = Boolean(decoded[0]);
  const canSell = Boolean(decoded[1]);
  const bought = decoded[2];
  const sold = decoded[4];
  const buyExpected = v3 ? expectedBuy : decoded[3];
  const sellExpected = v3 ? expectedSell : decoded[5];
  return checkedResult({
    method,
    pool,
    canBuy,
    canSell: canBuy ? canSell : "not_checked",
    buyTax: canBuy ? taxPercent(buyExpected, bought) : null,
    sellTax: canSell ? taxPercent(sellExpected, sold) : null,
    buyGas: Number(decoded[6]) || null,
    sellGas: canSell ? Number(decoded[7]) || null : Number(decoded[7]) || null,
    note: canBuy
      ? canSell
        ? `Read-only ${v3 ? "V3" : "V2"} buy and sell simulation completed against the discovered pool.`
        : "Simulated sell reverted on-chain."
      : "Simulated buy reverted on-chain.",
  });
}

async function runHelperSimulation({ rpcCall, method, chain, address, pool, wrapped }) {
  const weth = lower(EVM_CHAINS[chain].wrapped);
  if (wrapped) {
    const data = encodeFunctionData({ abi: HELPER_ABI, functionName: "simulateWrapped", args: [weth] });
    const decoded = decodeHelper("simulateWrapped", await callHelper(rpcCall, method, data));
    return checkedResult({
      method,
      pool: weth,
      canBuy: Boolean(decoded[0]),
      canSell: Boolean(decoded[1]),
      buyTax: 0,
      sellTax: 0,
      buyGas: Number(decoded[6]),
      sellGas: Number(decoded[7]),
      note: "Token is the chain wrapped native asset. Simulated WETH deposit as buy and withdraw as sell through public RPC.",
    });
  }

  const router = resolveRouter(chain, pool);
  if (!router?.address) {
    return notCheckedSimulation("No compatible Uniswap V2-style or V3 router is configured for the discovered pool.", pool.pairAddress);
  }

  if (router.kind === "v2") {
    const data = encodeFunctionData({
      abi: HELPER_ABI,
      functionName: "simulateV2",
      args: [router.address, address, pool.quote || weth, weth, DEADLINE],
    });
    const decoded = decodeHelper("simulateV2", await callHelper(rpcCall, method, data));
    return helperOutcome({ method, pool: pool.pairAddress, decoded, v3: false });
  }

  const fee = pool.fee || 3000;
  let expectedBuy = null;
  try {
    expectedBuy = await expectedV3Buy(rpcCall, router.quoter, weth, pool.quote || weth, address, fee);
  } catch {
    expectedBuy = null;
  }
  const data = encodeFunctionData({
    abi: HELPER_ABI,
    functionName: "simulateV3",
    args: [router.address, address, pool.quote || weth, weth, fee],
  });
  const decoded = decodeHelper("simulateV3", await callHelper(rpcCall, method, data));
  let expectedSell = null;
  if (decoded[1] && decoded[2] > 0n) {
    try {
      expectedSell = await expectedV3Sell(rpcCall, router.quoter, weth, pool.quote || weth, address, decoded[2], fee);
    } catch {
      expectedSell = null;
    }
  }
  return helperOutcome({ method, pool: pool.pairAddress, decoded, expectedBuy, expectedSell, v3: true });
}

async function runSequentialWrapped(rpcCall, chain) {
  const weth = lower(EVM_CHAINS[chain].wrapped);
  const calls = await simulateCalls(rpcCall, [
    { from: SIM_CALLER, to: weth, data: "0xd0e30db0", value: "0x" + SIM_AMOUNT_WEI.toString(16), gas: CALL_GAS },
    { from: SIM_CALLER, to: weth, data: encodeBalanceOf(SIM_CALLER), gas: CALL_GAS },
    { from: SIM_CALLER, to: weth, data: "0x2e1a7d4d" + pad32(SIM_AMOUNT_WEI.toString(16)), gas: CALL_GAS },
  ]);
  const bought = callSucceeded(calls[1]) ? decodeUint(calls[1].returnData, 0) : 0n;
  const canBuy = callSucceeded(calls[0]) && bought > 0n;
  const canSell = callSucceeded(calls[2]);
  return checkedResult({
    method: "eth_simulateV1",
    pool: weth,
    canBuy,
    canSell,
    buyTax: canBuy ? 0 : null,
    sellTax: canSell ? 0 : null,
    buyGas: hexToNumber(calls[0].gasUsed),
    sellGas: hexToNumber(calls[2].gasUsed),
    note: "Token is the chain wrapped native asset. Simulated WETH deposit as buy and withdraw as sell through public RPC.",
  });
}

async function runSequentialV2({ rpcCall, chain, address, pool }) {
  const weth = lower(EVM_CHAINS[chain].wrapped);
  const router = resolveRouter(chain, pool);
  if (router?.kind !== "v2" || !router.address) {
    return runHelperSimulation({ rpcCall, method: "eth_simulateV1", chain, address, pool, wrapped: false });
  }
  const paths = tradePaths(weth, pool.quote, address);
  let expectedBuy = null;
  try {
    expectedBuy = await getAmountsOut(rpcCall, router.address, SIM_AMOUNT_WEI, paths.buy);
  } catch {
    expectedBuy = null;
  }

  const buyData = encodeBuyV2(paths.buy, SIM_CALLER);
  const buyCalls = await simulateCalls(rpcCall, [
    { from: SIM_CALLER, to: router.address, data: buyData, value: "0x" + SIM_AMOUNT_WEI.toString(16), gas: CALL_GAS },
    { from: SIM_CALLER, to: address, data: encodeBalanceOf(SIM_CALLER), gas: CALL_GAS },
  ]);
  const buyGas = hexToNumber(buyCalls[0].gasUsed);
  if (!callSucceeded(buyCalls[0])) {
    return checkedResult({
      method: "eth_simulateV1",
      pool: pool.pairAddress,
      canBuy: false,
      canSell: "not_checked",
      buyTax: null,
      sellTax: null,
      buyGas,
      sellGas: null,
      note: "Simulated buy reverted on-chain.",
    });
  }
  const bought = callSucceeded(buyCalls[1]) ? decodeUint(buyCalls[1].returnData, 0) : 0n;
  if (bought <= 0n) {
    return checkedResult({
      method: "eth_simulateV1",
      pool: pool.pairAddress,
      canBuy: false,
      canSell: "not_checked",
      buyTax: null,
      sellTax: null,
      buyGas,
      sellGas: null,
      note: "Simulated buy received 0 tokens.",
    });
  }

  let expectedSell = null;
  try {
    expectedSell = await getAmountsOut(rpcCall, router.address, bought, paths.sell);
  } catch {
    expectedSell = null;
  }

  const sellCalls = await simulateCalls(rpcCall, [
    { from: SIM_CALLER, to: router.address, data: buyData, value: "0x" + SIM_AMOUNT_WEI.toString(16), gas: CALL_GAS },
    { from: SIM_CALLER, to: address, data: encodeApprove(router.address), gas: CALL_GAS },
    { from: SIM_CALLER, to: router.address, data: encodeSellV2(bought, paths.sell, SIM_CALLER), gas: CALL_GAS },
    { from: SIM_CALLER, to: weth, data: encodeBalanceOf(SIM_CALLER), gas: CALL_GAS },
  ]);
  const sellOk = callSucceeded(sellCalls[2]);
  const sellGas = hexToNumber(sellCalls[2].gasUsed);
  const sold = sellOk && callSucceeded(sellCalls[3]) ? decodeUint(sellCalls[3].returnData, 0) : 0n;
  const canSell = sellOk && sold > 0n;
  return checkedResult({
    method: "eth_simulateV1",
    pool: pool.pairAddress,
    canBuy: true,
    canSell,
    buyTax: taxPercent(expectedBuy, bought),
    sellTax: canSell ? taxPercent(expectedSell, sold) : null,
    buyGas,
    sellGas,
    note: canSell
      ? "Read-only V2 buy and sell simulation completed against the discovered pool."
      : "Simulated sell reverted on-chain.",
  });
}

async function trySimulateV1(ctx) {
  if (ctx.wrapped) return runSequentialWrapped(ctx.rpcCall, ctx.chain);
  if (ctx.pool.kind === "v3") {
    return runHelperSimulation({ ...ctx, method: "eth_simulateV1" });
  }
  return runSequentialV2(ctx);
}

async function simulateTokenTradeInner({ chain, address, pool, rpcCall, timeoutMs }) {
  const chainKey = String(chain || "").toLowerCase();
  if (chainKey === "solana" || !EVM_CHAINS[chainKey]) {
    return notCheckedSimulation("Buy/sell simulation is only available for EVM chains with public JSON-RPC.");
  }
  const token = lower(address);
  const rpc = typeof rpcCall === "function" ? rpcCall : createChainRpc(chainKey, { timeoutMs: Math.min(4000, timeoutMs) });
  const wrapped = token === lower(EVM_CHAINS[chainKey].wrapped);

  let resolvedPool = null;
  if (!wrapped) {
    try {
      resolvedPool = await pickPool(chainKey, token, pool, rpc);
    } catch (err) {
      return notCheckedSimulation(`Buy/sell simulation was not checked: pool discovery failed (${String(err?.message || err)}).`);
    }
    if (!resolvedPool) return notCheckedSimulation("No compatible DEX pool was found for buy/sell simulation.");
    if (!resolveRouter(chainKey, resolvedPool)?.address) {
      return notCheckedSimulation(
        "No compatible Uniswap V2-style or V3 router is configured for the discovered pool.",
        resolvedPool.pairAddress
      );
    }
  }

  const ctx = { rpcCall: rpc, chain: chainKey, address: token, pool: resolvedPool, wrapped };

  try {
    return await trySimulateV1(ctx);
  } catch (err) {
    if (!isUnsupportedError(err) && String(err?.message || "").toLowerCase().includes("timed out")) {
      throw err;
    }
  }

  try {
    return await runHelperSimulation({ ...ctx, method: "eth_call" });
  } catch (err) {
    return notCheckedSimulation(
      `Buy/sell simulation was not checked: public RPC did not support eth_simulateV1 or eth_call state overrides (${String(err?.message || err)}).`,
      resolvedPool?.pairAddress || null
    );
  }
}

export async function simulateTokenTrade({ chain, address, pool = null, rpcCall, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const budget = Math.max(500, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
  try {
    return await withTimeout(
      simulateTokenTradeInner({ chain, address, pool, rpcCall, timeoutMs: budget }),
      budget,
      "trade simulation"
    );
  } catch (err) {
    return notCheckedSimulation(
      `Buy/sell simulation was not checked: ${String(err?.message || err || "unavailable")}.`,
      pool?.pairAddress || pool?.address || null
    );
  }
}
