const url =
  "https://x402-tools.onrender.com/watch?chain=base&addresses=0x6657697fa3c0ff5b2d1b9de07257eb2216f0d80c&changes_since=2026-12-26T00:00:00.000Z";
const res = await fetch(url, { headers: { accept: "application/json" } });
if (res.status === 402) {
  console.log("HTTP 402 Payment Required");
} else {
  const body = await res.json();
  const row = body.results?.[0];
  console.log(row?.turned_hostile, row?.risk_level, row?.changes_since?.length ?? 0);
}
