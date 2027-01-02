const url =
  "https://x402-tools.onrender.com/approval-check?chain=base&token=0x4200000000000000000000000000000000000006&spender=0x2626664c2603336e57b271c5c0b26f421741e481&amount=unlimited";
const res = await fetch(url, { headers: { accept: "application/json" } });
if (res.status === 402) {
  console.log("HTTP 402 Payment Required");
} else {
  const body = await res.json();
  console.log(body.risk_level, (body.reasons || []).join("; "));
}
