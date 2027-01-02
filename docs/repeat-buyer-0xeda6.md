# Repeat buyer 0xeda6…d776

Wallet: `0xeda6e1203f26d0e68a0d57c10317ae03a093d776`

This note uses this shop's payment log and the public Base Blockscout explorer. It does not identify a person. Addresses only.

## Label

`monitor`

Evidence: the wallet's Base token activity is USDC `transferWithAuthorization` payments to many pay-to addresses, including this shop. No DEX swap token balances were present. Fungible holdings were USDC plus a memo token, not traded assets. That pattern matches repeated paid API checks, not trading.

## Payments to this shop

Times are Central Time (UTC-6). Amounts are atomic USDC. A route is named only when the amount matches one price. Several routes share a price, so those rows list the matching routes.

| Time (CT) | Atomic USDC | Matching routes | Transaction |
| --- | ---: | --- | --- |
| 2026-12-27 7:10:56 AM | 2000 | /price or /gas | `0x8ba16eeed205865f81807e478f90afbf4d231b44c409de573a6b12ac2bbaa383` |
| 2026-12-27 3:20:36 PM | 2000 | /price or /gas | `0x237c8a8e0930abe9ca18f1f976e79dd5a184285a98ea4e1881082893c363604b` |
| 2026-12-28 2:00:26 PM | 5000 | /tx, /watch, or /approval-check | `0x19ad8667d88526082950217e3ca9c33a42f5dc84dae40a28e53ea0ef52d72c14` |
| 2026-12-29 10:40:52 AM | 10000 | /report, /dex, /dex/trending, or /pre-trade | `0xe975e5c96c7e677187bd4c55ca3cfe6b3180f5c5c78e144aa9f4e0293c2ea845` |
| 2026-12-30 3:50:49 AM | 10000 | /report, /dex, /dex/trending, or /pre-trade | `0xb70efff48150a3924c8c93f33c27b4917244b1a214d03c289ba9ff05650d80d8` |
| 2026-12-30 4:10:41 AM | 10000 | /report, /dex, /dex/trending, or /pre-trade | `0xf8745a027bd657aa6ebf88299e1eda56d979f844d7c97a000d6e696ce0ff5a18` |
| 2026-12-31 2:20:57 AM | 10000 | /report, /dex, /dex/trending, or /pre-trade | `0x053a7e9d8223a8c9a02bf9d8369e9b0aa57ce863250819a34e00b7b0654e17b1` |
| 2027-01-02 3:30:49 AM | 20000 | /safety, /wallet, /dex/liquidity, /dex/new-pairs, or /launches | `0x4f5ea652f52fa24edb372bea43429fa66ffe4dc04f5101bd3556cff535a6e281` |

Source: `data/funnel.json`.

## Other on-chain activity

- Outgoing Base USDC transfers on 2027-01-02 used `transferWithAuthorization`, the x402 payment method, to many pay-to addresses besides this shop. Examples: `0x62959ad94daff673d77c471d38dabae7f4751eb1`, `0x106b88c3a5d88a9fa079e5bc43ca0aa4f91e722e`. Explorer: https://base.blockscout.com/address/0xeda6e1203f26d0e68a0d57c10317ae03a093d776
- No swap router activity showed up in the token holdings. The wallet holds USDC and a memo token, plus two NFTs. It does not hold a traded token inventory.
- ETH balance was 0. Gas for the payments is paid by the transaction sender, not by this wallet's ETH.
- First observed USDC funding: 128 USDC on 2026-11-29 from `0x6fa5b6d93e2539caea358518d3fe8f75418e5a1d`, transaction `0x324f506104713d556b952d4808f123b23d15908d7134e8a350e9fad9e0155ed5`. Later incoming USDC amounts are small `handleOps` transfers from other addresses. The funding address is recorded only as an address.

## Limits

The payment log stores the amount, not the route path, so a shared price cannot be narrowed to one route. Blockscout pages were read on 2027-01-02. This note is not published on the shop pages.
