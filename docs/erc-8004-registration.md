# ERC-8004 registration

Registered on 2027-01-01.

## Spec and registries

- Spec: https://eips.ethereum.org/EIPS/eip-8004
- Official contracts README: https://github.com/erc-8004/erc-8004-contracts
- Base Identity Registry: `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`
- Base Reputation Registry: `0x8004BAa17C55a88189AE136b182e5fdA19dE9b63`

The registration file is served at:

- `GET /.well-known/agent-registration.json`

`/.well-known/agent.json` remains the A2A agent card. The ERC-8004 spec uses `/.well-known/agent-registration.json` for optional domain verification.

## On-chain registration

On 2027-01-01, Base agentId `1244996` was registered on `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` (`eip155:8453`).

- `ownerOf(1244996)`: `0x859356E04F08C0b575996B5826c5f294B6Fe454C`
- `tokenURI(1244996)`: `https://x402-tools.onrender.com/.well-known/agent-registration.json`

The served registration file includes:

```json
[{"agentId": 1244996, "agentRegistry": "eip155:8453:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"}]
```
