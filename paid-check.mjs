// Factual list of what paid GET /pre-trade returns.
// Used on free /preview and /pre-trade?trial=true responses.

export const PAID_CHECK_INCLUDES = [
  "Read-only sell and honeypot simulation, including can_sell, buy_tax, and sell_tax",
  "Deployer history from public JSON-RPC",
  "LP lock or burn check",
  "Coverage for base, ethereum, bsc, arbitrum, polygon, solana, robinhood, and ink",
  "Paid GET /pre-trade calls are not limited by the 3-per-UTC-day trial quota",
];
