import { json, optionsResponse } from "@/lib/http";
import { LIMITS } from "@/lib/limits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return json({
    name: "vintage",
    description:
      "Point-in-time (vintage) macroeconomic data for Chile. Open, no authentication required.",
    docs: "https://github.com/alonsoburon/vintage#api",
    openapi: "/api/openapi.json",
    mcp: "/api/mcp",
    mcp_tools: [
      "list_series",
      "search_series",
      "get_series",
      "get_observations",
      "get_vintages",
      "compare_vintages",
      "get_revisions",
      "compare_series",
    ],
    limits: {
      burst_per_minute: LIMITS.burstPerMinute,
      daily_requests_per_ip: LIMITS.dailyPerIp,
      daily_requests_global: LIMITS.dailyGlobal,
      max_limit: 20_000,
      exceeded_status: 429,
    },
    endpoints: [
      {
        method: "GET",
        path: "/api/openapi.json",
        description: "OpenAPI 3.1.0 JSON specification for the REST and MCP API.",
      },
      {
        method: "GET",
        path: "/api/health",
        description: "Service and database health.",
      },
      {
        method: "GET",
        path: "/api/v1/series",
        description:
          "List series (also at /api/series). Query params: source, frequency (daily|weekly|monthly|quarterly|annual), q (search by id, name, description or source).",
      },
      {
        method: "GET",
        path: "/api/v1/series/{id}",
        description: "Series metadata plus its latest observations (also at /api/series/{id}).",
      },
      {
        method: "GET",
        path: "/api/v1/series/{id}/observations",
        description:
          "Observations (also at /api/series/{id}/observations). Query params: from, to, as_of, history, limit, offset, format (json|csv).",
      },
      {
        method: "GET",
        path: "/api/v1/series/{id}/vintages",
        description: "Every publication date (vintage) archived for the series (also at /api/series/{id}/vintages).",
      },
      {
        method: "GET",
        path: "/api/v1/compare",
        description:
          "Align and compare 2-5 series point-in-time. Query params: series (comma-separated ids), as_of, from, to, align (union|intersection), normalize (none|index100), limit.",
      },
      {
        method: "GET",
        path: "/api/v1/series/{id}/export",
        description:
          "Bulk download as CSV or JSON attachment. Query params: format (json|csv), as_of, from, to, history, limit, offset.",
      },
    ],
  });
}

export { optionsResponse as OPTIONS } from "@/lib/http";
