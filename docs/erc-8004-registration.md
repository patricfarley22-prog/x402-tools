# ERC-8004 registration draft

Research date: 1 January 2027.

## Spec and registries

- Spec: https://eips.ethereum.org/EIPS/eip-8004
- Official contracts README: https://github.com/erc-8004/erc-8004-contracts
- Base Identity Registry: `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`
- Base Reputation Registry: `0x8004BAa17C55a88189AE136b182e5fdA19dE9b63`

The official README lists those Base addresses. A public Base RPC `eth_getCode` call on 1 January 2027 returned contract code at the Identity Registry.

The registration file is served at:

- `GET /.well-known/agent-registration.json`

`/.well-known/agent.json` remains the A2A agent card. The ERC-8004 spec uses `/.well-known/agent-registration.json` for optional domain verification.

`registrations` is empty until an on-chain `agentId` exists. After registration, add:

```json
{
  "agentId": 0,
  "agentRegistry": "eip155:8453:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"
}
```

Replace `0` with the minted agent id.

## Gas check

On 1 January 2027, `eth_estimateGas` for `register(string)` from `0x859356e04f08c0b575996b5826c5f294b6fe454c` with agent URI `https://x402-tools.onrender.com/.well-known/agent-registration.json` returned 207335 gas. Base gas price was about 0.006 gwei. Estimated fee was about 0.00000124 ETH. The wallet balance read at the same time was 0.000652 ETH.

## Patric's to-do

This needs your wallet. Do not paste a seed phrase or private key anywhere.

1. Confirm the live file opens: https://x402-tools.onrender.com/.well-known/agent-registration.json
2. Open a Base wallet for `0x859356e04f08c0b575996b5826c5f294b6fe454c`.
3. Open the Identity Registry on Basescan: https://basescan.org/address/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432#writeContract
4. Connect the wallet.
5. Call `register` with this exact `agentURI`:

```
https://x402-tools.onrender.com/.well-known/agent-registration.json
```

6. Confirm the transaction. Expected gas is about 207,000. Expected fee is a small fraction of a cent at the gas price checked above.
7. Copy the `agentId` from the `Registered` event.
8. Send that agent id so the registration file can be updated. Do not send a private key.

Verify:

```
https://basescan.org/tx/<transaction-hash>
```

The transaction should call `register` on `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` and emit `Registered`.
