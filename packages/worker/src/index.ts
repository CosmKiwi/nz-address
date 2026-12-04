import { renderDemoHtml } from "./demo-html.js";
import type { Env } from "./env.js";
import { handleMcpRequest } from "./mcp.js";
import { edgeReverseGeocode, edgeSearch, getIsolateIndex } from "./r2-engine.js";

const ALLOWED_DATA_FILES = new Set([
  "road_names.bin",
  "corridors.bin",
  "suburbs.bin",
  "strings.bin",
  "numbers.bin",
  "manifest.json",
  "LINZ_ATTRIBUTION.txt",
]);

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range",
  "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function contentTypeFor(fileName: string): string {
  if (fileName.endsWith(".json")) return "application/json; charset=utf-8";
  if (fileName.endsWith(".txt")) return "text/plain; charset=utf-8";
  if (fileName.endsWith(".js")) return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

async function serveR2File(
  request: Request,
  env: Env,
  r2Key: string,
  fileName: string,
): Promise<Response> {
  const contentType = contentTypeFor(fileName);
  const cacheControl = "public, max-age=86400";
  const rangeHeader = request.headers.get("range");

  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return withCors(new Response("Invalid Range header", { status: 416 }));
    }

    const head = await env.ADDRESS_BUCKET.head(r2Key);
    if (!head) {
      return withCors(new Response("Not found", { status: 404 }));
    }

    const start = Number.parseInt(match[1], 10);
    const end = match[2]
      ? Math.min(Number.parseInt(match[2], 10), head.size - 1)
      : head.size - 1;

    if (start >= head.size || start > end) {
      return withCors(
        new Response("Range Not Satisfiable", {
          status: 416,
          headers: { "Content-Range": `bytes */${head.size}` },
        }),
      );
    }

    const length = end - start + 1;
    const obj = await env.ADDRESS_BUCKET.get(r2Key, {
      range: { offset: start, length },
    });
    if (!obj) {
      return withCors(new Response("Not found", { status: 404 }));
    }

    return withCors(
      new Response(obj.body, {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Range": `bytes ${start}-${end}/${head.size}`,
          "Content-Length": String(length),
          "Accept-Ranges": "bytes",
          "Cache-Control": cacheControl,
        },
      }),
    );
  }

  const obj = await env.ADDRESS_BUCKET.get(r2Key);
  if (!obj) {
    return withCors(new Response("Not found", { status: 404 }));
  }

  return withCors(
    new Response(obj.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(obj.size),
        "Accept-Ranges": "bytes",
        "Cache-Control": cacheControl,
      },
    }),
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const basePath = (env.BASE_PATH ?? "/nz-address").replace(/\/$/, "");
    const prefix = (env.R2_PREFIX ?? "v1").replace(/^\/|\/$/g, "");

    // Normalize subpath under BASE_PATH (e.g. /nz-address/*)
    let subPath = url.pathname;
    if (basePath && subPath === basePath) {
      return Response.redirect(`${url.origin}${basePath}/`, 301);
    }
    if (basePath && subPath.startsWith(`${basePath}/`)) {
      subPath = subPath.slice(basePath.length);
    }

    // 1. Reference & live benchmark page
    if (subPath === "/" || subPath === "/index.html") {
      return new Response(renderDemoHtml(basePath), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        },
      });
    }

    // 2. Standalone Web Component browser bundle (stored in R2 under prefix)
    if (subPath === "/nz-address-search.bundle.js") {
      const key = prefix
        ? `${prefix}/nz-address-search.bundle.js`
        : "nz-address-search.bundle.js";
      return serveR2File(request, env, key, "nz-address-search.bundle.js");
    }

    // 3. Static binary index mirror with HTTP 206 Range support
    if (subPath.startsWith("/data/")) {
      const fileName = subPath.slice("/data/".length);
      if (!ALLOWED_DATA_FILES.has(fileName)) {
        return withCors(new Response("Not found", { status: 404 }));
      }
      const r2Key = prefix ? `${prefix}/${fileName}` : fileName;
      return serveR2File(request, env, r2Key, fileName);
    }

    // 4. Edge REST API: GET /api/search?q=...&limit=8
    if (subPath === "/api/search" && request.method === "GET") {
      const q = (url.searchParams.get("q") || "").trim();
      const limit = Math.min(
        25,
        Math.max(1, Number.parseInt(url.searchParams.get("limit") || "8", 10)),
      );
      if (!q) {
        return withCors(
          Response.json({ error: "Missing query parameter: q" }, { status: 400 }),
        );
      }
      try {
        const result = await edgeSearch(env.ADDRESS_BUCKET, prefix, q, limit);
        return withCors(Response.json(result));
      } catch (err) {
        return withCors(
          Response.json(
            {
              error:
                err instanceof Error ? err.message : "Edge search failed",
            },
            { status: 500 },
          ),
        );
      }
    }

    // 5. Edge Reverse Geocode API: GET /api/reverse?lat=...&lon=...&limit=5
    if (subPath === "/api/reverse" && request.method === "GET") {
      const lat = Number.parseFloat(url.searchParams.get("lat") || "");
      const lon = Number.parseFloat(url.searchParams.get("lon") || "");
      const limit = Math.min(
        25,
        Math.max(1, Number.parseInt(url.searchParams.get("limit") || "5", 10)),
      );
      if (Number.isNaN(lat) || Number.isNaN(lon)) {
        return withCors(
          Response.json(
            { error: "Missing or invalid numeric query parameters: lat, lon" },
            { status: 400 },
          ),
        );
      }
      try {
        const result = await edgeReverseGeocode(
          env.ADDRESS_BUCKET,
          prefix,
          lat,
          lon,
          limit,
        );
        return withCors(Response.json(result));
      } catch (err) {
        return withCors(
          Response.json(
            {
              error:
                err instanceof Error
                  ? err.message
                  : "Edge reverse geocode failed",
            },
            { status: 500 },
          ),
        );
      }
    }

    // 6. Health / dataset version endpoint
    if (subPath === "/api/health" && request.method === "GET") {
      try {
        const { state, coldStart, initMs } = await getIsolateIndex(
          env.ADDRESS_BUCKET,
          prefix,
        );
        return withCors(
          Response.json({
            ok: true,
            coldStart,
            initMs: Number(initMs.toFixed(2)),
            manifest: state.manifest,
          }),
        );
      } catch (err) {
        return withCors(
          Response.json(
            {
              ok: false,
              error: err instanceof Error ? err.message : "Index unavailable",
            },
            { status: 500 },
          ),
        );
      }
    }

    // 6. MCP Streamable HTTP JSON-RPC endpoint
    if (subPath === "/mcp" && request.method === "POST") {
      const res = await handleMcpRequest(request, env.ADDRESS_BUCKET, prefix);
      return withCors(res);
    }

    return withCors(new Response("Not found", { status: 404 }));
  },
};
