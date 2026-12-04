import type { R2Bucket } from "./env.js";
import { edgeReverseGeocode, edgeSearch } from "./r2-engine.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_SERVER_INFO = {
  name: "nz-address-mcp",
  version: "0.1.0",
};

const MCP_TOOLS = [
  {
    name: "nz_address_search",
    description:
      "Search New Zealand street corridors and addresses (2.43M LINZ addresses) using static binary indexes and R2 byte-range reads.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Partial or full New Zealand address or street name.",
        },
        limit: {
          type: "number",
          description: "Maximum number of results to return (default 8, max 25).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "nz_address_geocode",
    description:
      "Geocode a New Zealand street address to exact LINZ WGS84 latitude/longitude coordinates.",
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description:
            "Full or partial New Zealand street address including house or unit number.",
        },
      },
      required: ["address"],
    },
  },
  {
    name: "nz_address_reverse_geocode",
    description:
      "Reverse geocode a WGS84 (lat, lon) coordinate to the nearest New Zealand LINZ street address(es) with distance in metres.",
    inputSchema: {
      type: "object",
      properties: {
        lat: {
          type: "number",
          description: "WGS84 latitude (e.g. -41.290659).",
        },
        lon: {
          type: "number",
          description: "WGS84 longitude (e.g. 174.78167).",
        },
        limit: {
          type: "number",
          description: "Maximum number of nearest addresses to return (default 5, max 25).",
        },
      },
      required: ["lat", "lon"],
    },
  },
];

function jsonRpcResult(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function jsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

export async function handleMcpRequest(
  request: Request,
  bucket: R2Bucket,
  prefix: string,
): Promise<Response> {
  let body: JsonRpcRequest;
  try {
    body = (await request.json()) as JsonRpcRequest;
  } catch {
    return Response.json(jsonRpcError(null, -32700, "Parse error"), {
      status: 400,
    });
  }

  const { id, method, params } = body;

  if (method === "initialize") {
    return Response.json(
      jsonRpcResult(id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: MCP_SERVER_INFO,
      }),
    );
  }

  if (method === "notifications/initialized") {
    return new Response(null, { status: 202 });
  }

  if (method === "tools/list") {
    return Response.json(jsonRpcResult(id, { tools: MCP_TOOLS }));
  }

  if (method === "tools/call") {
    const toolName = String(params?.name || "");
    const args = (params?.arguments || {}) as Record<string, unknown>;

    if (toolName === "nz_address_search") {
      const query = String(args.query || "").trim();
      const limit = Math.min(25, Math.max(1, Number(args.limit) || 8));
      if (!query) {
        return Response.json(
          jsonRpcError(id, -32602, "Missing required argument: query"),
          { status: 400 },
        );
      }

      const res = await edgeSearch(bucket, prefix, query, limit);
      return Response.json(
        jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          structuredContent: res,
        }),
      );
    }

    if (toolName === "nz_address_geocode") {
      const address = String(args.address || "").trim();
      if (!address) {
        return Response.json(
          jsonRpcError(id, -32602, "Missing required argument: address"),
          { status: 400 },
        );
      }

      const res = await edgeSearch(bucket, prefix, address, 5);
      const best = res.addresses[0] ?? null;
      const payload = {
        found: best !== null,
        match: best,
        alternatives: res.addresses.slice(1),
        isNearestFallback: res.isNearestFallback,
        telemetry: res.telemetry,
      };

      return Response.json(
        jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          structuredContent: payload,
        }),
      );
    }

    if (toolName === "nz_address_reverse_geocode") {
      const lat = Number(args.lat);
      const lon = Number(args.lon);
      const limit = Math.min(25, Math.max(1, Number(args.limit) || 5));
      if (Number.isNaN(lat) || Number.isNaN(lon)) {
        return Response.json(
          jsonRpcError(id, -32602, "Missing or invalid numeric arguments: lat, lon"),
          { status: 400 },
        );
      }

      const res = await edgeReverseGeocode(bucket, prefix, lat, lon, limit);
      return Response.json(
        jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          structuredContent: res,
        }),
      );
    }

    return Response.json(
      jsonRpcError(id, -32601, `Unknown tool: ${toolName}`),
      { status: 404 },
    );
  }

  return Response.json(
    jsonRpcError(id, -32601, `Method not found: ${String(method)}`),
    { status: 404 },
  );
}
