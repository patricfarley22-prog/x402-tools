# Research note: X Layer

Research only. Nothing in this note is built. Date: 1 January 2027.

## Chain facts

OKX documents X Layer mainnet as chain id 196, gas token OKB, public RPCs `https://rpc.xlayer.tech` and `https://xlayerrpc.okx.com`. Source: https://web3.okx.com/onchainos/dev-docs/xlayer/developer/build-on-xlayer/network-information

On 1 January 2027, `eth_chainId` on `https://rpc.xlayer.tech` returned `0xc4` (196). `eth_blockNumber` on `https://xlayerrpc.okx.com` returned a current block. OKX docs say the public RPCs are limited to 100 requests per second per IP: https://web3.okx.com/onchainos/dev-docs/xlayer/developer/rpc-endpoints/rpc-endpoints

## Activity

DefiLlama, checked 1 January 2027, listed X Layer DeFi TVL at about $319.69 million, stablecoins at about $1.388 billion, and 24h DEX volume at about $59.76 million. Source: https://defillama.com/chain/x-layer

Those figures are a third-party snapshot. They show the chain has measurable DEX activity. They are not an OKX official volume report.

## DEXes

Uniswap's official blog says Uniswap went live on X Layer on 15 January 2026 and calls Uniswap the preferred DEX of X Layer: https://blog.uniswap.org/uniswap-is-now-live-on-x-layer

DefiLlama also lists PotatoSwap, DYORSwap, and smaller venues. Those listings are third-party. This note treats Uniswap as the DEX confirmed by Uniswap's own announcement.

## Launchpads

No OKX official launchpad registry was found. DefiLlama lists launchpad entries including Ignix, Flap sh, XLaunch, ChainGPT, and ALPHA Launchpad. XLaunch publishes its own docs at https://xlaunch.fun/docs and says it runs on chain 196. That is the project's own claim, not an OKX verification.

## Does adding X Layer make sense?

A later chain add is technically possible: public RPCs work, chain id 196 is documented, and Uniswap is live. It would be a new chain in `/pre-trade`, not a new paid route. It is not required for the current Base USDC shop. OKX.AI payments are documented as X Layer only, so X Layer support would matter more if Patric later lists on OKX.AI. Until launchpad contracts are verified from official project or OKX docs, launchpad detection on X Layer should stay out of scope.
