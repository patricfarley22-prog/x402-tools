import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const url =
  "https://x402-tools.onrender.com/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006";
const key = process.env.BUYER_PRIVATE_KEY || process.env.X402_BUYER_PRIVATE_KEY;
const fetchImpl = key
  ? wrapFetchWithPaymentFromConfig(fetch, {
      schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(privateKeyToAccount(key)) }],
    })
  : fetch;
const res = await fetchImpl(url, { headers: { accept: "application/json" } });
if (res.status === 402) {
  console.log("HTTP 402 Payment Required");
} else {
  const body = await res.json();
  const skip = body.verdict_rating === "HIGH_RISK" || body.can_sell === false;
  console.log(skip ? "skip buy" : "pre-trade", body.verdict_rating, body.can_sell);
}
