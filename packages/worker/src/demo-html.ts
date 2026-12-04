export function renderDemoHtml(basePath: string): string {
  const cleanBase = basePath.replace(/\/$/, "");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>NZ Address — Local-First &amp; Edge Benchmark | cosm.kiwi</title>
    <style>
      :root {
        --bg: #f8fafc;
        --card: #ffffff;
        --border: #e2e8f0;
        --fg: #0f172a;
        --muted: #475569;
        --accent: #2563eb;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--bg);
        color: var(--fg);
        font-family: system-ui, -apple-system, sans-serif;
        line-height: 1.5;
      }
      main {
        max-width: 980px;
        margin: 2.5rem auto;
        padding: 0 1.25rem 3rem;
        display: flex;
        flex-direction: column;
        gap: 1.5rem;
      }
      header h1 {
        margin: 0 0 0.35rem;
        font-size: 1.85rem;
        letter-spacing: -0.025em;
      }
      header p {
        margin: 0;
        color: var(--muted);
        max-width: 72ch;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
        gap: 1.25rem;
      }
      .card {
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 1.25rem;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
      }
      .card h2 {
        margin: 0 0 0.25rem;
        font-size: 1.05rem;
      }
      .subtitle {
        margin: 0 0 1rem;
        font-size: 0.85rem;
        color: var(--muted);
      }
      .edge-input {
        width: 100%;
        padding: 0.55rem 0.75rem;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        font-size: 0.95rem;
        outline: none;
      }
      .edge-input:focus {
        border-color: var(--accent);
        box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
      }
      .edge-results {
        margin-top: 0.5rem;
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
      }
      .edge-item {
        padding: 0.45rem 0.65rem;
        border: 1px solid var(--border);
        border-radius: 8px;
        background: #f8fafc;
        font-size: 0.88rem;
      }
      .edge-item small {
        display: block;
        color: var(--muted);
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 0.78rem;
      }
      .telemetry {
        margin-top: 0.9rem;
        padding: 0.65rem 0.75rem;
        border-radius: 8px;
        background: #f8fafc;
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 0.78rem;
        color: #334155;
        min-height: 2.5rem;
      }
      pre {
        margin: 0.5rem 0 0;
        padding: 0.75rem;
        background: #0f172a;
        color: #e2e8f0;
        border-radius: 8px;
        overflow-x: auto;
        font-size: 0.82rem;
      }
      code {
        font-family: ui-monospace, SFMono-Regular, monospace;
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <h1>@cosmkiwi/nz-address</h1>
        <p>
          2.43M LINZ New Zealand addresses packed into static binary files (~1.9 MB street index + 18.5 MB
          <code>numbers.bin</code>) on Cloudflare R2. Compare the <strong>Local Client</strong> tier and the
          <strong>Cloudflare Edge Worker</strong> tier live below.
        </p>
      </header>

      <div class="grid">
        <section class="card">
          <h2>Tier 1: Local Client + HTTP 206 Range</h2>
          <p class="subtitle">
            <code>&lt;nz-address-search&gt;</code> loads the ~1.9 MB index once, searches in &lt;0.5 ms locally, and Range-fetches ~600 B on select.
          </p>
          <nz-address-search
            id="local-search"
            cdn-url="${cleanBase}/data"
            placeholder="Enter a New Zealand address..."
          ></nz-address-search>
          <div id="local-selected" class="telemetry">Select an address to see coordinates &amp; telemetry.</div>
        </section>

        <section class="card">
          <h2>Tier 2: Cloudflare Edge Worker + R2 Range</h2>
          <p class="subtitle">
            0 KB client index download. Queries <code>GET ${cleanBase}/api/search?q=...</code> against native R2 byte ranges.
          </p>
          <input
            id="edge-input"
            class="edge-input"
            type="text"
            autocomplete="off"
            placeholder="Enter a New Zealand address..."
          />
          <div id="edge-results" class="edge-results"></div>
          <div id="edge-telemetry" class="telemetry">Type 3+ characters to query the Edge Worker.</div>
        </section>
      </div>

      <section class="card">
        <h2>Endpoints &amp; Integration</h2>
        <pre><code># Static binary R2 mirror (CORS + HTTP 206 Range)
https://cosm.kiwi${cleanBase}/data/manifest.json

# Edge REST API (forward & reverse geocode)
curl "https://cosm.kiwi${cleanBase}/api/search?q=55+Cable+Street+Wellington"
curl "https://cosm.kiwi${cleanBase}/api/reverse?lat=-41.290659&lon=174.78167"

# MCP Server (JSON-RPC 2.0: nz_address_search, nz_address_geocode, nz_address_reverse_geocode)
POST https://cosm.kiwi${cleanBase}/mcp</code></pre>
      </section>
    </main>

    <script type="module" src="${cleanBase}/nz-address-search.bundle.js"></script>
    <script type="module">
      const localEl = document.getElementById("local-search");
      const localOut = document.getElementById("local-selected");
      let lastRange = "";

      localEl.addEventListener("telemetry", (e) => {
        const t = e.detail;
        if (t.stage === "range-fetch") {
          lastRange = t.fromCache
            ? "Range: cache hit (0 B)"
            : \`Range: \${t.byteLength} B in \${t.durationMs.toFixed(2)} ms\`;
        } else if (t.stage === "corridor-search") {
          localOut.textContent = \`Stage 1: \${t.durationMs.toFixed(2)} ms (\${t.resultCount} corridors) | \${lastRange || "no Range yet"}\`;
        }
      });

      localEl.addEventListener("select", (e) => {
        const a = e.detail;
        localOut.textContent = \`\${a.fullAddress}\\nCoords: \${a.lat}, \${a.lon} | \${lastRange}\`;
      });

      const edgeInput = document.getElementById("edge-input");
      const edgeResults = document.getElementById("edge-results");
      const edgeTelemetry = document.getElementById("edge-telemetry");
      let edgeSeq = 0;

      edgeInput.addEventListener("input", async () => {
        const q = edgeInput.value.trim();
        const seq = ++edgeSeq;
        if (q.length < 3) {
          edgeResults.innerHTML = "";
          edgeTelemetry.textContent = "Type 3+ characters to query the Edge Worker.";
          return;
        }
        const t0 = performance.now();
        const res = await fetch(\`${cleanBase}/api/search?q=\${encodeURIComponent(q)}&limit=5\`);
        const data = await res.json();
        if (seq !== edgeSeq) return;

        const rtt = (performance.now() - t0).toFixed(1);
        const t = data.telemetry;
        edgeTelemetry.textContent = \`RTT: \${rtt} ms | Stage1: \${t.stage1Ms} ms | Stage2: \${t.stage2Ms} ms (\${t.r2RangeBytes} B R2) | cold=\${t.coldStart}\`;

        if (data.addresses?.length) {
          edgeResults.innerHTML = data.addresses
            .map((a) => \`<div class="edge-item"><strong>\${a.fullAddress}</strong><small>\${a.lat}, \${a.lon}</small></div>\`)
            .join("");
        } else if (data.corridors?.length) {
          edgeResults.innerHTML = data.corridors
            .map((c) => \`<div class="edge-item"><strong>\${c.roadName} \${c.roadType}</strong><small>\${c.suburb}, \${c.cityOrTa} (\${c.leafCount} addresses)</small></div>\`)
            .join("");
        } else {
          edgeResults.innerHTML = \`<div class="edge-item">No matches</div>\`;
        }
      });
    </script>
  </body>
</html>`;
}
