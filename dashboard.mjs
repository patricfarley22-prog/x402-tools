function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function catalogJson({ payTo, network, prices }) {
  return {
    service: "Patric's x402 Tools",
    tools: {
      "/report": `${prices.report} - Crypto launchpad fee leaderboard (DefiLlama data)`,
      "/safety?chain=base&address=0x...": `${prices.safety} - Coin safety check: honeypot, taxes, top-10 holders, dev wallet, locked liquidity`,
      "/price?symbol=ETH": `${prices.price} - Token price lookup by symbol or chain+address (DefiLlama + DexScreener)`,
      "/wallet?chain=base&address=0x...": `${prices.wallet} - Wallet security screen: phishing, mixer, sanctions, stealing, honeypot links`,
      "/gas?chain=base": `${prices.gas} - EVM gas snapshot: gwei plus USD cost of a transfer and a swap`,
      "/dex?address=0x...": `${prices.dex} - DexScreener pool snapshot: liquidity, volume, txns, price, FDV, market cap`,
      "/dex/trending?chain=all&limit=10": `${prices.dexTrending} - Top surging DEX pairs ranked by volume and activity`,
      "/dex/liquidity?token=0x...&tradeSizeUsd=1000": `${prices.dexLiquidity} - Aggregated token liquidity depth, concentration, buy/sell ratios, and slippage heuristic`,
      "/dex/new-pairs?chain=all&minLiquidityUsd=5000": `${prices.dexNewPairs} - Freshly created DEX pools with age, liquidity, volume, and risk flags`,
      "/bundle?address=0x...&chain=base": `${prices.bundle} - Pre-trade pack: price, safety, DEX pools, and gas in one call`,
      "/audit?token=0x...&chain=base": `${prices.audit} - Solana + Base token safety/rug audit: liquidity, authorities or honeypot/tax flags, holders, risk level`,
      "/launches?chain=all&minLiquidity=10000": `${prices.launches} - Pre-screened fresh Base & Solana launches: pair age, liquidity, volume, buy/sell ratio, safety flags`,
      "/deep-audit?token=0x...&chain=base": `${prices.deepAudit} - Composite audit: safety, DEX pair health, live price, holders, and launch signals`,
    },
    free: ["/", "/preview", "/health", "/check", "/llms.txt", "/openapi.json", "/.well-known/x402", "/.well-known/x402.json", "/stats", "/logo.png", "/favicon.ico", "/bazaar-status"],
    network: network + " (Base mainnet)",
    payTo,
  };
}

export function wantsJsonCatalog(req) {
  const format = String(req.query?.format || "").trim().toLowerCase();
  if (format === "json") return true;
  const accept = String(req.headers?.accept || "").toLowerCase();
  return /(?:^|,)\s*application\/json\s*(?:;|,|$)/.test(accept);
}

export function renderDashboard({ payTo, publicBaseUrl, network, facilitatorUrl, prices }) {
  const base = escapeHtml(publicBaseUrl);
  const pay = escapeHtml(payTo);
  const net = escapeHtml(network);
  const facilitator = escapeHtml(facilitatorUrl);

  const endpoints = [
    {
      id: "report",
      path: "/report",
      price: prices.report,
      category: "markets",
      title: "Launchpad fee report",
      description: "Top 15 crypto launchpads by 7-day fees, market share, biggest gainers, and Robinhood Chain launchpads.",
      params: "No query params",
      curl: `curl -i "${publicBaseUrl}/report"`,
    },
    {
      id: "safety",
      path: "/safety",
      price: prices.safety,
      category: "safety",
      title: "Coin safety check",
      description: "PASS / CAUTION / SKIP screen for honeypot risk, taxes, top-10 holders, dev wallet, and locked liquidity.",
      params: "chain=base | ethereum | bsc | arbitrum | polygon | robinhood, address=0x...",
      curl: `curl -i "${publicBaseUrl}/safety?chain=base&address=0x4200000000000000000000000000000000000006"`,
    },
    {
      id: "price",
      path: "/price",
      price: prices.price,
      category: "markets",
      title: "Token price lookup",
      description: "USD price by ticker or chain + address, with 24h change, liquidity, and volume when available.",
      params: "symbol=ETH or chain=base & address=0x...",
      curl: `curl -i "${publicBaseUrl}/price?chain=base&address=0x4200000000000000000000000000000000000006"`,
    },
    {
      id: "wallet",
      path: "/wallet",
      price: prices.wallet,
      category: "safety",
      title: "Wallet security screen",
      description: "CLEAN / CAUTION / FLAGGED screen for phishing, mixers, sanctions, stealing, and honeypot links.",
      params: "chain=base | ethereum | bsc | arbitrum | polygon, address=0x...",
      curl: `curl -i "${publicBaseUrl}/wallet?chain=base&address=0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb"`,
    },
    {
      id: "gas",
      path: "/gas",
      price: prices.gas,
      category: "network",
      title: "EVM gas snapshot",
      description: "Live gwei plus estimated USD cost of a transfer and a swap on Base and other EVM chains.",
      params: "optional chain=base | ethereum | bsc | arbitrum | polygon | all (default base)",
      curl: `curl -i "${publicBaseUrl}/gas?chain=base"`,
    },
    {
      id: "dex",
      path: "/dex",
      price: prices.dex,
      category: "markets",
      title: "DEX pool snapshot",
      description: "DexScreener pools sorted by liquidity, with volume, txns, price, FDV, and market cap.",
      params: "address=0x... or q=WETH, optional chain=base | solana | ethereum | bsc | arbitrum | polygon",
      curl: `curl -i "${publicBaseUrl}/dex?address=0x4200000000000000000000000000000000000006&chain=base"`,
    },
    {
      id: "dex-trending",
      path: "/dex/trending",
      price: prices.dexTrending,
      category: "markets",
      title: "DEX trending pairs",
      description: "Top surging DEX pairs ranked by 24h/1h volume and transaction activity.",
      params: "optional chain=base | solana | ethereum | all (default all), limit=10 (max 25)",
      curl: `curl -i "${publicBaseUrl}/dex/trending?chain=all&limit=10"`,
    },
    {
      id: "dex-liquidity",
      path: "/dex/liquidity",
      price: prices.dexLiquidity,
      category: "markets",
      title: "DEX liquidity depth",
      description: "Aggregated pool liquidity for a token, with concentration, buy/sell ratios, and a constant-product slippage heuristic.",
      params: "token=0x... or Solana mint (address= alias), optional chain, optional tradeSizeUsd=1000",
      curl: `curl -i "${publicBaseUrl}/dex/liquidity?token=0x4200000000000000000000000000000000000006&chain=base&tradeSizeUsd=1000"`,
    },
    {
      id: "dex-new-pairs",
      path: "/dex/new-pairs",
      price: prices.dexNewPairs,
      category: "markets",
      title: "DEX new pairs",
      description: "Freshly created DEX pools with age, liquidity, initial volume, buy/sell counts, and basic risk flags.",
      params: "optional chain=base | solana | ethereum | all, minLiquidityUsd=5000, limit=10 (max 25)",
      curl: `curl -i "${publicBaseUrl}/dex/new-pairs?chain=all&minLiquidityUsd=5000&limit=10"`,
    },
    {
      id: "bundle",
      path: "/bundle",
      price: prices.bundle,
      category: "bundle",
      title: "Pre-trade bundle",
      description: "One call that returns price, safety, DEX pools, and gas for a token. Built for trading agents.",
      params: "address=0x..., optional chain=base (default base)",
      curl: `curl -i "${publicBaseUrl}/bundle?address=0x4200000000000000000000000000000000000006&chain=base"`,
    },
    {
      id: "audit",
      path: "/audit",
      price: prices.audit,
      category: "safety",
      title: "Token safety audit",
      description: "One-shot Solana + Base rug screen with liquidity, authorities or honeypot/tax flags, holders, and a risk level.",
      params: "token=0x... or Solana mint, optional chain=base | solana (auto-detects if omitted)",
      curl: `curl -i "${publicBaseUrl}/audit?token=0x4200000000000000000000000000000000000006&chain=base"`,
    },
    {
      id: "launches",
      path: "/launches",
      price: prices.launches,
      category: "markets",
      title: "Fresh token launches",
      description: "Pre-screened Base and Solana launches and boosted pairs with age, liquidity, volume, buy/sell ratio, and quick flags.",
      params: "optional chain=base | solana | all, minLiquidity=10000",
      curl: `curl -i "${publicBaseUrl}/launches?chain=all&minLiquidity=10000"`,
    },
    {
      id: "deep-audit",
      path: "/deep-audit",
      price: prices.deepAudit,
      category: "bundle",
      title: "Deep token audit",
      description: "Composite screen that combines safety, DEX pair health, live price, holders, and launch signals into one verdict.",
      params: "token=0x... or Solana mint (address= alias), optional chain=base | solana | ethereum | bsc | arbitrum | polygon",
      curl: `curl -i "${publicBaseUrl}/deep-audit?token=0x4200000000000000000000000000000000000006&chain=base"`,
    },
  ];

  const cards = endpoints
    .map(
      (ep) => `
      <article class="card" data-category="${escapeHtml(ep.category)}">
        <div class="card-top">
          <span class="route">${escapeHtml(ep.path)}</span>
          <span class="price">${escapeHtml(ep.price)}</span>
        </div>
        <h3>${escapeHtml(ep.title)}</h3>
        <p>${escapeHtml(ep.description)}</p>
        <p class="params"><span>Query</span> ${escapeHtml(ep.params)}</p>
        <button class="copy" type="button" data-curl="${escapeHtml(ep.curl)}">Copy curl</button>
      </article>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>x402-tools — Pay-Per-Call Crypto APIs for AI Agents</title>
  <meta name="description" content="Pay-per-call crypto APIs for AI agents. Native USDC on Base mainnet via x402 and the PayAI facilitator.">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" href="/logo.png">
  <link rel="apple-touch-icon" href="/logo.png">
  <meta property="og:title" content="x402-tools — Pay-Per-Call Crypto APIs for AI Agents">
  <meta property="og:description" content="Running a vending machine that only works for robots. Paid crypto data APIs for AI agents on Base USDC.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${base}/">
  <meta property="og:image" content="${base}/logo.png">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="x402-tools — Pay-Per-Call Crypto APIs for AI Agents">
  <meta name="twitter:description" content="Running a vending machine that only works for robots.">
  <meta name="twitter:image" content="${base}/logo.png">
  <style>
    :root {
      --bg: #07090d;
      --bg-2: #0e131b;
      --card: #121925;
      --line: #243044;
      --text: #e8eef8;
      --muted: #93a0b5;
      --accent: #3ee0b0;
      --accent-2: #6ea8ff;
      --warn: #f5c451;
      --danger: #ff7b7b;
      --shadow: 0 18px 50px rgba(0,0,0,.35);
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif; }
    a { color: var(--accent-2); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .wrap { width: min(1120px, calc(100% - 32px)); margin: 0 auto; }
    header { padding: 28px 0 12px; }
    .hero { display: flex; justify-content: space-between; gap: 20px; align-items: flex-start; flex-wrap: wrap; }
    .brand { display: flex; gap: 14px; align-items: flex-start; }
    .brand img { width: 56px; height: 56px; border-radius: 14px; border: 1px solid var(--line); background: #0e131b; }
    h1 { margin: 0 0 8px; font-size: clamp(1.5rem, 3vw, 2.15rem); letter-spacing: -0.03em; }
    .tagline { margin: 0 0 12px; color: var(--accent); font-size: clamp(1.05rem, 2.2vw, 1.35rem); font-weight: 650; letter-spacing: -0.02em; }
    .lede { margin: 0; color: var(--muted); max-width: 62ch; }
    .pills { display: flex; gap: 8px; flex-wrap: wrap; }
    .pill { border: 1px solid var(--line); background: #101722; color: var(--text); border-radius: 999px; padding: 6px 12px; font-size: 13px; }
    .pill.ok { border-color: #1f6b55; color: var(--accent); }
    .pill.wait { border-color: #6a5420; color: var(--warn); }
    .pill.bad { border-color: #6d3030; color: var(--danger); }
    nav.links { display: flex; gap: 14px; flex-wrap: wrap; margin: 18px 0 8px; color: var(--muted); font-size: 14px; }
    section { margin: 28px 0; }
    h2 { margin: 0 0 12px; font-size: 1.15rem; }
    .panel { background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 18px; box-shadow: var(--shadow); }
    .preview-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; margin-bottom: 14px; }
    .muted { color: var(--muted); font-size: 14px; }
    button, .tab { appearance: none; border: 1px solid var(--line); background: #172131; color: var(--text); border-radius: 10px; padding: 8px 12px; cursor: pointer; font: inherit; }
    button:hover, .tab:hover { border-color: #3b4d68; }
    .tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
    .tab.active { background: #16382e; border-color: #2f8d70; color: var(--accent); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 14px; }
    .card { background: var(--bg-2); border: 1px solid var(--line); border-radius: 16px; padding: 16px; display: flex; flex-direction: column; gap: 8px; min-height: 230px; min-width: 0; }
    .card-top { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
    .route { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--accent-2); }
    .price { color: var(--accent); font-weight: 700; }
    .card h3 { margin: 0; font-size: 1.02rem; }
    .card p { margin: 0; color: var(--muted); font-size: 14px; }
    .params { overflow-wrap: anywhere; word-break: break-word; }
    .params span { color: var(--text); font-weight: 600; margin-right: 6px; }
    .copy { margin-top: auto; align-self: flex-start; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--line); vertical-align: middle; }
    th { color: var(--muted); font-weight: 600; }
    .bar { height: 8px; background: #1b2738; border-radius: 99px; overflow: hidden; min-width: 90px; }
    .bar > span { display: block; height: 100%; background: linear-gradient(90deg, #2bb890, #6ea8ff); }
    pre { margin: 12px 0 0; background: #0a1018; border: 1px solid var(--line); border-radius: 12px; padding: 12px; overflow: auto; font-size: 12px; color: #c9d7ea; }
    #mcp { scroll-margin-top: 16px; }
    #mcp pre { white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    footer { padding: 10px 0 36px; color: var(--muted); font-size: 13px; }
    .error { color: var(--danger); }
    @media (max-width: 640px) {
      table, thead, tbody, th, td, tr { display: block; }
      thead { display: none; }
      tr { border-bottom: 1px solid var(--line); padding: 8px 0; }
      td { border: 0; padding: 3px 0; }
      td[data-label]::before { content: attr(data-label) ": "; color: var(--muted); }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="hero">
        <div class="brand">
          <img src="/logo.png" width="56" height="56" alt="x402-tools logo">
          <div>
          <h1>x402-tools — Pay-Per-Call Crypto APIs for AI Agents</h1>
          <p class="tagline">Running a vending machine that only works for robots.</p>
          <p class="lede">Ten paid GET endpoints. Agents pay a few cents of native USDC on Base, then get JSON back. This page is the live storefront; machines can still request <code>?format=json</code>.</p>
          </div>
        </div>
        <div class="pills">
          <span class="pill ok">Base mainnet USDC · ${net}</span>
          <span class="pill" id="bazaar-pill">PayAI Bazaar · checking…</span>
        </div>
      </div>
      <nav class="links">
        <a href="/preview">/preview</a>
        <a href="/llms.txt">/llms.txt</a>
        <a href="/openapi.json">/openapi.json</a>
        <a href="/.well-known/x402">/.well-known/x402</a>
        <a href="/check">/check</a>
        <a href="#mcp">MCP setup</a>
        <a href="https://github.com/patricfarley22-prog/x402-tools">GitHub</a>
        <a href="/?format=json">JSON catalog</a>
      </nav>
    </header>

    <section>
      <div class="panel">
        <div class="preview-head">
          <div>
            <h2>Live /preview Output</h2>
            <p class="muted" id="preview-status">Fetching free launchpad fee data…</p>
          </div>
          <button type="button" id="refresh-preview">Refresh</button>
        </div>
        <div id="preview-table"></div>
        <pre id="preview-json">{}</pre>
      </div>
    </section>

    <section id="mcp">
      <div class="panel">
        <h2>MCP / One-Command Setup</h2>
        <p class="muted">Plug all 13 paid endpoints plus free <code>/preview</code> into Cursor, Claude Desktop, Windsurf, or any MCP client.</p>
        <pre>npx -y github:patricfarley22-prog/x402-tools</pre>
        <p class="muted">Free preview works immediately. Paid tools auto-pay Base USDC when <code>X402_BUYER_PRIVATE_KEY</code> is set. <a href="https://github.com/patricfarley22-prog/x402-tools#use-in-cursor--claude-desktop--any-ai-agent-1-command">README setup</a></p>
      </div>
    </section>

    <section>
      <h2>Paid endpoints</h2>
      <div class="tabs" id="tabs">
        <button class="tab active" type="button" data-filter="all">All</button>
        <button class="tab" type="button" data-filter="markets">Markets</button>
        <button class="tab" type="button" data-filter="safety">Safety</button>
        <button class="tab" type="button" data-filter="network">Network</button>
        <button class="tab" type="button" data-filter="bundle">Bundle</button>
      </div>
      <div class="grid" id="endpoint-grid">${cards}
      </div>
    </section>

    <footer>
      Payments settle in native USDC on Base to <code>${pay}</code> through <a href="${facilitator}">${facilitator}</a>.
      Market and safety data only. Not financial advice.
    </footer>
  </div>
  <script>
    const PAY_TO = ${JSON.stringify(payTo)};
    const money = (n) => {
      const v = Number(n) || 0;
      if (v >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M";
      if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "k";
      return "$" + v.toLocaleString();
    };

    function setBazaarPill(text, kind) {
      const el = document.getElementById("bazaar-pill");
      el.textContent = text;
      el.className = "pill" + (kind ? " " + kind : "");
    }

    async function loadBazaar() {
      try {
        const res = await fetch("/bazaar-status", { headers: { accept: "application/json" } });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
        if (data.listed > 0) setBazaarPill("PayAI Bazaar · " + data.listed + " listed", "ok");
        else setBazaarPill("PayAI Bazaar · awaiting first paid call", "wait");
      } catch (err) {
        setBazaarPill("PayAI Bazaar · status unavailable", "bad");
      }
    }

    function renderPreview(data) {
      const rows = Array.isArray(data.preview) ? data.preview : [];
      const max = Math.max(1, ...rows.map((r) => Number(r.fees7d) || 0));
      if (!rows.length) {
        document.getElementById("preview-table").innerHTML = '<p class="error">No preview rows returned.</p>';
        return;
      }
      document.getElementById("preview-table").innerHTML =
        "<table><thead><tr><th>Launchpad</th><th>7d fees</th><th>Share</th><th>24h</th><th>7d change</th></tr></thead><tbody>" +
        rows.map((r) => {
          const fees = Number(r.fees7d) || 0;
          const width = Math.max(6, Math.round((fees / max) * 100));
          const change = r.change7dPct == null ? "—" : ((r.change7dPct > 0 ? "+" : "") + r.change7dPct + "%");
          return "<tr><td data-label='Launchpad'><strong>" + String(r.name || "") + "</strong><div class='muted'>" +
            (Array.isArray(r.chains) ? r.chains.join(", ") : "") +
            "</div></td><td data-label='7d fees'>" + money(fees) + "<div class='bar'><span style='width:" + width + "%'></span></div></td><td data-label='Share'>" +
            (r.share7dPct == null ? "—" : r.share7dPct + "%") + "</td><td data-label='24h'>" + money(r.fees24h) +
            "</td><td data-label='7d change'>" + change + "</td></tr>";
        }).join("") +
        "</tbody></table>";
    }

    async function loadPreview() {
      const status = document.getElementById("preview-status");
      status.textContent = "Fetching free launchpad fee data…";
      try {
        const res = await fetch("/preview", { headers: { accept: "application/json" } });
        const data = await res.json();
        document.getElementById("preview-json").textContent = JSON.stringify(data, null, 2);
        if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
        renderPreview(data);
        status.textContent = "Live DefiLlama preview · top 3 launchpads by 7-day fees";
      } catch (err) {
        status.innerHTML = '<span class="error">Could not load /preview: ' + String(err.message || err) + "</span>";
      }
    }

    document.getElementById("refresh-preview").addEventListener("click", loadPreview);
    document.getElementById("tabs").addEventListener("click", (event) => {
      const btn = event.target.closest(".tab");
      if (!btn) return;
      document.querySelectorAll(".tab").forEach((el) => el.classList.toggle("active", el === btn));
      const filter = btn.getAttribute("data-filter");
      document.querySelectorAll("#endpoint-grid .card").forEach((card) => {
        card.style.display = filter === "all" || card.getAttribute("data-category") === filter ? "" : "none";
      });
    });
    document.getElementById("endpoint-grid").addEventListener("click", async (event) => {
      const btn = event.target.closest(".copy");
      if (!btn) return;
      const curl = btn.getAttribute("data-curl") || "";
      try {
        await navigator.clipboard.writeText(curl);
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = "Copy curl"; }, 1200);
      } catch {
        btn.textContent = "Copy failed";
        setTimeout(() => { btn.textContent = "Copy curl"; }, 1200);
      }
    });

    loadPreview();
    loadBazaar();
  </script>
</body>
</html>`;
}
