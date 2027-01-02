# Robot Bridge

Research and simulation only. Date: 2 January 2027. This note does not add a paid route, change a price, or change the live shop. It is not flight authorization, not legal advice, and not a guarantee that a machine or a token is safe.

## What the shop could offer later

Two checks fit the current shop: a drone flight-facts check, and a machine identity check. Both would be proposed routes only. No price is set here.

## Drone flight check

A later route could return go, caution, or no-go style facts for a US location. The labels would describe the public data. They would not authorize a flight.

Inputs: latitude, longitude, and a time window.
Outputs: weather facts, daylight, published airspace constraints, and a plain label.

### Part 108 status

The FAA final rule for routine beyond-visual-line-of-sight flight, Part 108, cleared White House review on 22 December 2026 as "Consistent with Change." As of 2 January 2027 it has not been published in the Federal Register and is not in effect. Until a final rule is published and takes effect, BVLOS flights still need a Part 107 waiver, exemption, or other case-by-case approval.

Sources:
- [OIRA review record, RIN 2120-AL82](https://www.reginfo.gov/public/do/eoDetails?rrid=1460211)
- [Autonomy Global, 24 December 2026](https://www.autonomyglobal.co/faas-part-108-bvlos-rule-clears-white-house-review-publication-is-next-but-no-date-is-set/)
- [DroneXL, 24 December 2026](https://dronexl.co/2026/12/24/part-108-clears-white-house-review-with-changes/)
- [Drone news January 2027](https://www.dronezon.com/drone-news-explained/january-2027/)

### Data sources and terms

| Source | What it gives | Terms |
| --- | --- | --- |
| NWS API `https://api.weather.gov` | Forecasts, alerts, observations. Needs a User-Agent. | [NWS API](https://www.weather.gov/documentation/services-web-api): open data, free for any purpose, with unpublished rate limits. [NWS disclaimer](https://www.weather.gov/disclaimer): public domain if not claimed as one's own, no implied NOAA endorsement, provided as-is. |
| Sunrise and sunset | Can be computed from latitude, longitude, and date. | Local calculation. No outside API required. |
| FAA UAS Facility Maps | Part 107 altitude grids near airports. | [FAA UAS Facility Maps](https://www.faa.gov/uas/commercial_operators/uas_facility_maps): planning only, not authorization. [UDDS how-to](https://udds-faa.opendata.arcgis.com/pages/how-to): not real time, no accuracy guarantee, FAA liability capped at $0, user indemnity. |
| FAA AIS data | Related airspace datasets. | [FAA AIS disclaimer](https://adds-faa.opendata.arcgis.com/pages/disclaimer): FAA is not liable for use of UDDS data. |
| B4UFLY | FAA lists approved apps. There is no single official public B4UFLY API on the FAA page. | [B4UFLY](https://www.faa.gov/uas/getting_started/b4ufly). Do not scrape a vendor app. |

A paid product that uses the FAA map data should show the FAA disclaimer and should not say the answer is an authorization.

## Machine identity check

A later route could answer whether a robot or agent ID is registered and whether its public record is in good standing. "Good standing" would mean the registry entry exists, the registration file resolves, and any published reputation or validation record is shown as stored. It would not mean the machine is safe to hire.

### ERC-8004

[ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) defines an Identity Registry, a Reputation Registry, and a Validation Registry for agents. An agent ID is an ERC-721 token. The token URI points at a registration file. This shop already registered Base agent `1244996` on Identity Registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`. See `docs/erc-8004-registration.md`.

A check can read `ownerOf`, `tokenURI`, and the registration file with public RPC and HTTPS. Missing data stays unknown.

### peaq and FABRIC

[peaq ID](https://www.peaq.xyz/blog/introducing-peaq-id-self-sovereign-identity-for-machines) describes machine IDs as decentralized identifiers plus verifiable credentials. The [peaq purple paper](https://www.peaq.xyz/purple-paper) says those machine IDs are aligned with ERC-8004. [peaq ERC-8004 docs](https://docs.peaq.xyz/peaqchain/build/advanced-operations/erc-8004/intro) list registry addresses. The mainnet registries on that page are for the escrow demo and use a custom interface, not the reference ABI.

OpenMind describes FABRIC as a coordination and identity layer for machines. [Pantera's November 2026 note](https://panteracapital.com/portfolio-spotlight-november-2026/) says OpenMind is building FABRIC so machines can authenticate and coordinate. A public FABRIC registry that this shop can query was not verified for this note.

## Who would pay, and how

Likely payers are drone operators, fleet software, and agent platforms that already pay per API call. Payment can use the same x402 USDC flow the shop already uses on Base. [Coinbase CDP Facilitator](https://docs.cdp.coinbase.com/x402/seller/facilitator) currently settles Base payments. The first 1,000 onchain facilitator transactions each month are free, then $0.001 each.

[Circle Nanopayments](https://www.circle.com/blog/circle-nanopayments-launches-on-testnet-as-the-core-primitive-for-agentic-economic-activity) launched on testnet in March 2026 for USDC amounts as small as $0.000001, using x402. That March note said the product was on testnet. This shop should not depend on nanopayments until a public mainnet status is confirmed.

No new price is proposed in this release.

## What is legal to use

- NWS data may be used if the shop does not claim it as its own or imply NOAA endorsement.
- FAA facility-map and AIS data may be shown with the FAA disclaimers. The maps are not flight authorization.
- ERC-8004 registry reads are public chain reads.
- Do not scrape B4UFLY vendor apps.
- Do not present a flight label as permission to fly.
- A machine-identity answer should say what was read and what was not checked.

## Robots that earn or pay for themselves

| Project | What is real today | What is still a demo |
| --- | --- | --- |
| OpenMind | OM1 was an open robot runtime. The [OM1 repository](https://github.com/OpenMind/OM1) says active development stopped in November 2026. | The February 2026 robot-dog recharge used Circle Nanopayments. [Pantera](https://panteracapital.com/portfolio-spotlight-november-2026/) says that demo ran on a test network and no real funds moved. |
| peaq | Machine IDs and ERC-8004 registries are documented. | The [peaq escrow page](https://docs.peaq.xyz/peaqchain/build/advanced-operations/erc-8004/omnichain-escrow) describes a demo that uses mock tokens. |
| Circle | Nanopayments are documented, and the March 2026 post says testnet. | A robot paying its own bill on mainnet was not verified here. |

A small shop like this one could later sell read-only facts: flight data labels, and whether an agent or machine ID is registered. It should not custody robot funds, sign robot payments, or claim that a machine is safe.

## Simulation and parts

- Simulation: `robot-sim/`
- Parts list, not purchased: `docs/robot-parts-list.md`
