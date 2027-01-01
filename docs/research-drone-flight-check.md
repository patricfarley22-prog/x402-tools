# Research note: drone flight check

Research only. Nothing in this note is built. Date: 1 January 2027. This is not flight authorization and not legal advice.

## Idea

A future route could return go, caution, or no-go style facts for a US location: current weather, daylight, and published airspace constraints. The labels would describe the data. They would not authorize a flight.

## Part 108 status

The White House OIRA record for RIN 2120-AL82, "Normalizing Unmanned Aircraft Systems Beyond Visual Line of Sight Operations," shows the final rule was received on 10 July 2026 and the review concluded on 22 December 2026 as "Consistent with Change." The publication date field is blank.

Source: https://www.reginfo.gov/public/do/eoDetails?rrid=1460211

A Federal Register search on 1 January 2027 still shows the 7 August 2025 proposed rule (90 FR 38212) and later comment notices. No final Part 108 rule was found. Until a final rule is published and takes effect, current Part 107 rules and existing waivers remain the operating path.

## Data sources

| Source | What it gives | Terms | Commercial use |
| --- | --- | --- | --- |
| NWS API `https://api.weather.gov` | Forecasts, alerts, observations. Requires a User-Agent. | https://www.weather.gov/documentation/services-web-api and https://www.weather.gov/disclaimer | NWS says the API data is open and free for any purpose. Do not claim it as your own or imply NWS endorsement. |
| Sunrise and sunset | Can be computed from latitude, longitude, and date. No outside API is required. | Local calculation | Yes, if computed locally. |
| FAA UAS Facility Maps | Part 107 altitude grids in controlled airspace. ArcGIS layer: https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer | Dataset terms on the FAA ArcGIS item. The map says it is not updated in real time and is not authorization. | The published terms allow use of the map data, with a disclaimer, no warranty, and an indemnity clause. Read the item terms before a paid product uses them. |
| FAA TFRs | `https://tfr.faa.gov/tfr3/export/json` | https://tfr.faa.gov/tfr3/AboutTFRWebsite.pdf and https://www.faa.gov/air_traffic/flight_info/aeronav/FAA_DATA_DISCLAIMER/ | FAA says the TFR site is informational and not a sole preflight source. AIS data is provided as-is. US government works are generally public domain, but the FAA disclaimer still applies. |
| B4UFLY | FAA lists approved B4UFLY apps. There is no single official public B4UFLY API documented on the FAA page. | https://www.faa.gov/uas/getting_started/b4ufly | Do not scrape a vendor app. Use the FAA datasets those apps also rely on, after checking each dataset's terms. |

## Cost

Target is $0 if the route uses NWS, local sunrise math, and the public FAA map and TFR feeds. Rate limits and cache windows still apply.
