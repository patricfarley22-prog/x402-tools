import { tool } from "ai";
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const key = process.env.BUYER_PRIVATE_KEY || process.env.X402_BUYER_PRIVATE_KEY;
const fetchImpl = key
  ? wrapFetchWithPaymentFromConfig(fetch, {
      schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(privateKeyToAccount(key)) }],
    })
  : fetch;

export const preTrade = tool({
  description: "Call x402-tools /pre-trade and skip HIGH_RISK or unsellable tokens.",
  execute: async ({ chain, address }) => {
    const res = await fetchImpl(`https://x402-tools.onrender.com/pre-trade?chain=${chain}&address=${address}`);
    if (res.status === 402) return { skip: true, status: 402 };
    const body = await res.json();
    return { skip: body.verdict_rating === "HIGH_RISK" || body.can_sell === false, ...body };
  },
});
