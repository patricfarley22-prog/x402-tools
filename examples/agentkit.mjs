import { x402ToolsActionProvider } from "x402-tools-agentkit";

const provider = x402ToolsActionProvider();
const action = provider.getActions().find((row) => row.name === "pre_trade_verdict");
const payload = JSON.parse(
  await action.invoke({
    chain: "base",
    address: "0x4200000000000000000000000000000000000006",
  })
);
const body = payload.result || {};
const rating = body.verdict_rating || body.verdict?.rating;
if (payload.status === 402) {
  console.log("HTTP 402 Payment Required");
} else if (rating === "HIGH_RISK" || body.can_sell === false) {
  console.log("skip buy", rating, body.can_sell);
} else {
  console.log("pre-trade", rating, body.can_sell);
}
