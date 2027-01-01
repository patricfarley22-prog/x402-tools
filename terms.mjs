// Free terms page. Information only. Not financial advice.

export const TERMS_UPDATED = "2027-01-01";
export const TERMS_REPO = "https://github.com/patricfarley22-prog/x402-tools";
export const TERMS_DATA_SOURCES =
  "https://github.com/patricfarley22-prog/x402-tools/blob/main/docs/data-sources.md";

export function termsDocument({ publicBaseUrl = "https://x402-tools.onrender.com" } = {}) {
  const base = String(publicBaseUrl || "").replace(/\/$/, "");
  return {
    updated: TERMS_UPDATED,
    html: `${base}/terms`,
    json: `${base}/terms.json`,
    summary: "Checks are information only. They are not financial advice. There is no guarantee of accuracy.",
    sections: [
      {
        id: "information",
        title: "Information only",
        text: "x402-tools returns on-chain and public-data checks. The output is information only. It is not financial advice, investment advice, or a recommendation to buy, sell, or hold any asset.",
      },
      {
        id: "accuracy",
        title: "No guarantee of accuracy",
        text: "Public RPCs, caches, and upstream sources can be late, incomplete, or wrong. A rating such as LOW_RISK, ELEVATED_RISK, HIGH_RISK, or INSUFFICIENT_DATA is an automated screen, not a guarantee of accuracy or of any future result.",
      },
      {
        id: "responsibility",
        title: "Buyer responsibility",
        text: "Buyers and agents are responsible for their own trades, payments, and decisions. Paying for a route buys the JSON response only. GET /pre-trade/batch costs $0.02. If at least one token returns LOW_RISK, ELEVATED_RISK, or HIGH_RISK, the call is charged once even when other tokens are marked not_checked. If no token returns one of those ratings, the response is HTTP 503 and the payment is not settled.",
      },
      {
        id: "data",
        title: "How data is handled",
        text: "The service does not store personal data such as names, emails, or account profiles. Free trial client IPs are stored only as salted SHA-256 hashes for the daily quota. Wallet addresses used in funnel counts come from public on-chain USDC payments to the payTo address. Committed snapshots in data/funnel.json and data/metrics files stay in the git repository until a later snapshot replaces them. Runtime verdict logs are kept for the metrics pages and are excluded from the npm package where noted.",
      },
      {
        id: "sources",
        title: "Data sources",
        text: `Outside data sources and their terms links are listed in ${TERMS_DATA_SOURCES}.`,
      },
      {
        id: "contact",
        title: "Contact",
        text: `Contact is through the GitHub repository: ${TERMS_REPO}.`,
      },
    ],
  };
}

export function renderTermsHtml(doc) {
  const sections = (doc.sections || [])
    .map(
      (section) => `<section>
      <h2>${escapeHtml(section.title)}</h2>
      <p>${linkify(section.text)}</p>
    </section>`
    )
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>x402-tools terms</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font: 16px/1.5 ui-sans-serif, system-ui, sans-serif; background: #0b1220; color: #e8eefc; }
    main { max-width: 760px; margin: 0 auto; padding: 32px 20px 64px; }
    a { color: #8ec5ff; }
  </style>
</head>
<body>
  <main>
    <p><a href="/">Storefront</a> · <a href="/terms.json">/terms.json</a> · <a href="/status">/status</a></p>
    <h1>Terms</h1>
    <p>Updated ${escapeHtml(doc.updated)}. ${escapeHtml(doc.summary)}</p>
    ${sections}
  </main>
</body>
</html>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function linkify(text) {
  return escapeHtml(text).replace(
    /(https:\/\/[^\s]+)/g,
    '<a href="$1">$1</a>'
  );
}
