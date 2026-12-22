import { DEFAULT_LIMIT, MAX_LIMIT } from "./http";
import { LIMITS } from "./limits";
import { SERIES } from "./series";

export const OPENAPI_VERSION = "3.1.0";
export const API_VERSION = "0.1.0";

export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description: string;
    license: { name: string; url: string };
    contact: { name: string; url: string };
  };
  servers: Array<{ url: string; description: string }>;
  tags: Array<{ name: string; description: string }>;
  paths: Record<string, Record<string, unknown>>;
  components: {
    parameters: Record<string, unknown>;
    responses: Record<string, unknown>;
    schemas: Record<string, unknown>;
  };
}

export function buildOpenApiSpec(
  serverUrl = "https://vintage-gray-one.vercel.app",
): OpenApiDocument {
  const normalizedServer = serverUrl.replace(/\/+$/, "");
  const seriesExamples = Object.fromEntries(
    SERIES.map((s) => [s.id, { value: s.id, summary: s.name }]),
  );

  return {
    openapi: OPENAPI_VERSION,
    info: {
      title: "Vintage API",
      version: API_VERSION,
      description:
        `Point-in-time (vintage) macroeconomic data API for Chile. Public, keyless, and rate-limited ` +
        `(${LIMITS.burstPerMinute} req/min/IP burst, ${LIMITS.dailyPerIp} req/day/IP, ${LIMITS.dailyGlobal} req/day global). ` +
        `Legacy unversioned routes under /api/series remain supported alongside /api/v1/series.`,
      license: {
        name: "MIT",
        url: "https://github.com/alonsoburon/vintage/blob/main/LICENSE",
      },
      contact: {
        name: "Vintage (Tucunar Labs)",
        url: "https://github.com/alonsoburon/vintage",
      },
    },
    servers: [
      {
        url: normalizedServer,
        description: "Vintage API server",
      },
    ],
    tags: [
      { name: "discovery", description: "API discovery and health endpoints." },
      { name: "series", description: "Macroeconomic series catalog and metadata." },
      {
        name: "observations",
        description: "Point-in-time (as_of) observations and revision vintages.",
      },
      {
        name: "export",
        description: "Bulk CSV and JSON downloads for backtesting and analysis.",
      },
      {
        name: "mcp",
        description: "Model Context Protocol (Streamable HTTP) endpoint for AI agents.",
      },
    ],
    paths: {
      "/api/openapi.json": {
        get: {
          tags: ["discovery"],
          operationId: "getOpenApiSpec",
          summary: "OpenAPI 3.1 specification",
          description: "Returns this machine-readable OpenAPI 3.1.0 discovery document.",
          responses: {
            "200": {
              description: "OpenAPI 3.1.0 JSON document",
              content: {
                "application/json": {
                  schema: { type: "object" },
                },
              },
            },
          },
        },
      },
      "/api/health": {
        get: {
          tags: ["discovery"],
          operationId: "getHealth",
          summary: "Service health check",
          description: "Checks API availability and Postgres connectivity.",
          responses: {
            "200": {
              description: "Service and database are healthy",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/HealthResponse" },
                },
              },
            },
            "503": {
              description: "Database is unreachable",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/HealthResponse" },
                },
              },
            },
          },
        },
      },
      "/api/v1/series": {
        get: {
          tags: ["series"],
          operationId: "listSeries",
          summary: "List or search series",
          description:
            "Lists all archived macroeconomic series with coverage and vintage counts. Filter by source, frequency, or free-text query q (case-insensitive substring match on id, name, description, or source).",
          parameters: [
            {
              name: "source",
              in: "query",
              required: false,
              description:
                "Case-insensitive substring filter matching series source or institution (e.g. 'bcch', 'ine', 'Banco Central de Chile').",
              schema: { type: "string" },
            },
            {
              name: "frequency",
              in: "query",
              required: false,
              description: "Filter by observation frequency.",
              schema: { $ref: "#/components/schemas/Frequency" },
            },
            {
              name: "q",
              in: "query",
              required: false,
              description:
                "Case-insensitive substring search term matching id, name, description, or source.",
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description: "Matching series list",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/SeriesListResponse" },
                },
              },
            },
            "400": { $ref: "#/components/responses/BadRequest" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
            "500": { $ref: "#/components/responses/InternalError" },
          },
        },
      },
      "/api/v1/series/{id}": {
        get: {
          tags: ["series"],
          operationId: "getSeries",
          summary: "Get series metadata and latest observations",
          description:
            "Returns metadata, coverage summary, and up to 5,000 latest-revision observations for a single series.",
          parameters: [{ $ref: "#/components/parameters/SeriesId" }],
          responses: {
            "200": {
              description: "Series metadata and observations",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/SeriesDetailResponse" },
                },
              },
            },
            "404": { $ref: "#/components/responses/NotFound" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
            "500": { $ref: "#/components/responses/InternalError" },
          },
        },
      },
      "/api/v1/series/{id}/observations": {
        get: {
          tags: ["observations"],
          operationId: "getObservations",
          summary: "Get point-in-time observations",
          description:
            "Returns observations for a series. Pass as_of for the point-in-time projection (greatest published_at <= as_of per obs_date), or history=true for every archived revision row.",
          parameters: [
            { $ref: "#/components/parameters/SeriesId" },
            { $ref: "#/components/parameters/AsOf" },
            { $ref: "#/components/parameters/From" },
            { $ref: "#/components/parameters/To" },
            { $ref: "#/components/parameters/History" },
            { $ref: "#/components/parameters/Format" },
            {
              name: "limit",
              in: "query",
              required: false,
              description: `Maximum rows to return (1-${MAX_LIMIT}). Defaults to ${DEFAULT_LIMIT} (or 5000 when history=true).`,
              schema: {
                type: "integer",
                minimum: 1,
                maximum: MAX_LIMIT,
                default: DEFAULT_LIMIT,
              },
            },
            { $ref: "#/components/parameters/Offset" },
          ],
          responses: {
            "200": {
              description: "Projected or historical observations in JSON or CSV",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ObservationsResponse" },
                },
                "text/csv": {
                  schema: {
                    type: "string",
                    description:
                      "RFC 4180 CSV with header: series_id,obs_date,value,published_at,source_url",
                  },
                },
              },
            },
            "400": { $ref: "#/components/responses/BadRequest" },
            "404": { $ref: "#/components/responses/NotFound" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
            "500": { $ref: "#/components/responses/InternalError" },
          },
        },
      },
      "/api/v1/series/{id}/vintages": {
        get: {
          tags: ["observations"],
          operationId: "getVintages",
          summary: "List archived publication dates (vintages)",
          description:
            "Returns every distinct publication timestamp archived for a series along with the observation count published in each vintage.",
          parameters: [{ $ref: "#/components/parameters/SeriesId" }],
          responses: {
            "200": {
              description: "Chronological list of vintages",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/VintagesResponse" },
                },
              },
            },
            "404": { $ref: "#/components/responses/NotFound" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
            "500": { $ref: "#/components/responses/InternalError" },
          },
        },
      },
      "/api/v1/series/{id}/revisions": {
        get: {
          tags: ["observations"],
          operationId: "getRevisions",
          summary: "Get point-in-time revision matrix",
          description:
            "Returns the revision triangle / release matrix for a series, grouping archived observation history by reference period with per-vintage snapshots, deltas, and summary statistics.",
          parameters: [
            { $ref: "#/components/parameters/SeriesId" },
            { $ref: "#/components/parameters/From" },
            { $ref: "#/components/parameters/To" },
            {
              name: "limit",
              in: "query",
              required: false,
              description: `Maximum history rows to load (1-${MAX_LIMIT}). Defaults to 5000.`,
              schema: {
                type: "integer",
                minimum: 1,
                maximum: MAX_LIMIT,
                default: 5_000,
              },
            },
            { $ref: "#/components/parameters/Offset" },
          ],
          responses: {
            "200": {
              description: "Revision matrix across archived vintages",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/RevisionsResponse" },
                },
              },
            },
            "400": { $ref: "#/components/responses/BadRequest" },
            "404": { $ref: "#/components/responses/NotFound" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
            "500": { $ref: "#/components/responses/InternalError" },
          },
        },
      },
      "/api/v1/compare": {
        get: {
          tags: ["observations"],
          operationId: "compareSeries",
          summary: "Align and compare 2-5 series point-in-time",
          description:
            "Aligns observations from 2 to 5 series on the union or intersection of obs_date for a shared point-in-time cutoff (as_of), with optional index100 normalization rebasing each series to 100 at its first non-null aligned point.",
          parameters: [
            {
              name: "series",
              in: "query",
              required: true,
              description: "Comma-separated list of 2 to 5 unique series identifiers (e.g. 'ipc,imacec').",
              schema: { type: "string", minLength: 1 },
            },
            { $ref: "#/components/parameters/AsOf" },
            { $ref: "#/components/parameters/From" },
            { $ref: "#/components/parameters/To" },
            {
              name: "align",
              in: "query",
              required: false,
              description: "Date alignment strategy across series.",
              schema: {
                type: "string",
                enum: ["union", "intersection"],
                default: "union",
              },
            },
            {
              name: "normalize",
              in: "query",
              required: false,
              description: "Optional normalization mode ('none' for raw values, 'index100' to rebase each series to 100 at its first non-null aligned point).",
              schema: {
                type: "string",
                enum: ["none", "index100"],
                default: "none",
              },
            },
            {
              name: "limit",
              in: "query",
              required: false,
              description: `Maximum rows to load per series (1-${MAX_LIMIT}). Defaults to ${DEFAULT_LIMIT}.`,
              schema: {
                type: "integer",
                minimum: 1,
                maximum: MAX_LIMIT,
                default: DEFAULT_LIMIT,
              },
            },
            { $ref: "#/components/parameters/Format" },
          ],
          responses: {
            "200": {
              description: "Aligned multi-series comparison rows",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/CompareResponse" },
                },
                "text/csv": {
                  schema: {
                    type: "string",
                    description:
                      "RFC 4180 CSV with header: obs_date,<series_1>,<series_2>,...",
                  },
                },
              },
            },
            "400": { $ref: "#/components/responses/BadRequest" },
            "404": { $ref: "#/components/responses/NotFound" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
            "500": { $ref: "#/components/responses/InternalError" },
          },
        },
      },
      "/api/v1/series/{id}/export": {
        get: {
          tags: ["export"],
          operationId: "exportSeries",
          summary: "Bulk export series observations as CSV or JSON",
          description:
            "Downloads point-in-time (as_of) or full revision history (history=true) for a series as an attachment with RFC 4180 CSV escaping or structured JSON metadata.",
          parameters: [
            { $ref: "#/components/parameters/SeriesId" },
            { $ref: "#/components/parameters/Format" },
            { $ref: "#/components/parameters/AsOf" },
            { $ref: "#/components/parameters/From" },
            { $ref: "#/components/parameters/To" },
            { $ref: "#/components/parameters/History" },
            {
              name: "limit",
              in: "query",
              required: false,
              description: `Maximum rows to export (1-${MAX_LIMIT}). Defaults to ${MAX_LIMIT}.`,
              schema: {
                type: "integer",
                minimum: 1,
                maximum: MAX_LIMIT,
                default: MAX_LIMIT,
              },
            },
            { $ref: "#/components/parameters/Offset" },
          ],
          responses: {
            "200": {
              description: "Downloadable CSV or JSON export attachment",
              headers: {
                "Content-Disposition": {
                  description: "Attachment filename for the export",
                  schema: { type: "string" },
                },
                "X-Vintage-Series": {
                  description: "Sanitized series identifier",
                  schema: { type: "string" },
                },
                "X-Vintage-As-Of": {
                  description: "Normalized ISO as_of cutoff or 'latest'",
                  schema: { type: "string" },
                },
                "X-Vintage-Row-Count": {
                  description: "Number of exported rows",
                  schema: { type: "integer" },
                },
                "X-Vintage-Truncated": {
                  description: "True when the row count reached the requested limit",
                  schema: { type: "boolean" },
                },
              },
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ExportJsonResponse" },
                },
                "text/csv": {
                  schema: {
                    type: "string",
                    description:
                      "RFC 4180 CSV with header: series_id,obs_date,value,published_at,source_url",
                  },
                },
              },
            },
            "400": { $ref: "#/components/responses/BadRequest" },
            "404": { $ref: "#/components/responses/NotFound" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
            "500": { $ref: "#/components/responses/InternalError" },
          },
        },
      },
      "/api/mcp": {
        post: {
          tags: ["mcp"],
          operationId: "mcpRequest",
          summary: "MCP JSON-RPC endpoint (Streamable HTTP)",
          description:
            "Model Context Protocol server exposing tools: list_series, search_series, get_series, get_observations, get_vintages, compare_vintages, get_revisions, and compare_series.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/McpJsonRpcRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "JSON-RPC response or SSE stream",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/McpJsonRpcResponse" },
                },
                "text/event-stream": {
                  schema: { type: "string" },
                },
              },
            },
            "429": { $ref: "#/components/responses/TooManyRequests" },
          },
        },
        get: {
          tags: ["mcp"],
          operationId: "mcpStream",
          summary: "MCP SSE stream",
          description: "Opens a server-sent events stream for the MCP Streamable HTTP transport.",
          responses: {
            "200": {
              description: "Server-sent events stream",
              content: {
                "text/event-stream": {
                  schema: { type: "string" },
                },
              },
            },
            "405": { description: "Method not allowed for stateless mode" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
          },
        },
        delete: {
          tags: ["mcp"],
          operationId: "mcpCloseSession",
          summary: "Close MCP session",
          description: "Terminates an active MCP Streamable HTTP session.",
          responses: {
            "200": { description: "Session closed" },
            "405": { description: "Method not allowed for stateless mode" },
            "429": { $ref: "#/components/responses/TooManyRequests" },
          },
        },
      },
    },
    components: {
      parameters: {
        SeriesId: {
          name: "id",
          in: "path",
          required: true,
          description: "Stable series identifier (e.g. 'ipc', 'imacec', 'pib').",
          schema: { type: "string", minLength: 1 },
          examples: seriesExamples,
        },
        AsOf: {
          name: "as_of",
          in: "query",
          required: false,
          description:
            "Point-in-time cutoff as ISO date (YYYY-MM-DD, interpreted as end-of-day UTC) or full ISO timestamp.",
          schema: { type: "string" },
        },
        From: {
          name: "from",
          in: "query",
          required: false,
          description: "Inclusive lower bound on obs_date (YYYY-MM-DD).",
          schema: { type: "string", format: "date" },
        },
        To: {
          name: "to",
          in: "query",
          required: false,
          description: "Inclusive upper bound on obs_date (YYYY-MM-DD).",
          schema: { type: "string", format: "date" },
        },
        History: {
          name: "history",
          in: "query",
          required: false,
          description:
            "When true, returns every archived revision row across all vintages instead of the as_of projection.",
          schema: { type: "boolean", default: false },
        },
        Format: {
          name: "format",
          in: "query",
          required: false,
          description: "Output serialization format.",
          schema: { type: "string", enum: ["json", "csv"], default: "json" },
        },
        Offset: {
          name: "offset",
          in: "query",
          required: false,
          description: "Non-negative row offset for pagination.",
          schema: { type: "integer", minimum: 0, default: 0 },
        },
      },
      responses: {
        BadRequest: {
          description: "Invalid query parameter",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
        NotFound: {
          description: "Unknown series identifier",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
        TooManyRequests: {
          description: "Rate limit or daily quota exceeded",
          headers: {
            "Retry-After": {
              description: "Seconds to wait before retrying",
              schema: { type: "integer" },
            },
            "X-RateLimit-Limit": {
              description: "Active quota limit that was exceeded",
              schema: { type: "integer" },
            },
            "X-RateLimit-Remaining": {
              description: "Remaining requests in the active window (0)",
              schema: { type: "integer" },
            },
          },
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RateLimitErrorResponse" },
            },
          },
        },
        InternalError: {
          description: "Unexpected server error",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
      },
      schemas: {
        Frequency: {
          type: "string",
          enum: ["daily", "weekly", "monthly", "quarterly", "annual"],
        },
        SeriesSummary: {
          type: "object",
          required: [
            "id",
            "name",
            "source",
            "unit",
            "frequency",
            "metadata",
            "observations",
            "vintages",
            "first_obs",
            "last_obs",
            "last_published_at",
          ],
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            source: { type: "string" },
            unit: { type: "string" },
            frequency: { $ref: "#/components/schemas/Frequency" },
            metadata: { type: "object", additionalProperties: true },
            observations: { type: "integer", minimum: 0 },
            vintages: { type: "integer", minimum: 0 },
            first_obs: { type: ["string", "null"], format: "date" },
            last_obs: { type: ["string", "null"], format: "date" },
            last_published_at: { type: ["string", "null"], format: "date-time" },
          },
        },
        Observation: {
          type: "object",
          required: [
            "series_id",
            "obs_date",
            "value",
            "published_at",
            "source_url",
          ],
          properties: {
            series_id: { type: "string" },
            obs_date: { type: "string", format: "date" },
            value: { type: "number" },
            published_at: { type: "string", format: "date-time" },
            source_url: { type: ["string", "null"], format: "uri" },
          },
        },
        Vintage: {
          type: "object",
          required: ["published_at", "observations"],
          properties: {
            published_at: { type: "string", format: "date-time" },
            observations: { type: "integer", minimum: 0 },
          },
        },
        SeriesListResponse: {
          type: "object",
          required: ["count", "series"],
          properties: {
            count: { type: "integer", minimum: 0 },
            series: {
              type: "array",
              items: { $ref: "#/components/schemas/SeriesSummary" },
            },
          },
        },
        SeriesDetailResponse: {
          type: "object",
          required: ["series", "observations"],
          properties: {
            series: { $ref: "#/components/schemas/SeriesSummary" },
            observations: {
              type: "array",
              items: { $ref: "#/components/schemas/Observation" },
            },
          },
        },
        ObservationsResponse: {
          type: "object",
          required: [
            "series",
            "as_of",
            "from",
            "to",
            "history",
            "limit",
            "offset",
            "count",
            "observations",
          ],
          properties: {
            series: { $ref: "#/components/schemas/SeriesSummary" },
            as_of: { type: ["string", "null"] },
            from: { type: ["string", "null"], format: "date" },
            to: { type: ["string", "null"], format: "date" },
            history: { type: "boolean" },
            limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
            offset: { type: "integer", minimum: 0 },
            count: { type: "integer", minimum: 0 },
            observations: {
              type: "array",
              items: { $ref: "#/components/schemas/Observation" },
            },
          },
        },
        VintagesResponse: {
          type: "object",
          required: ["series", "count", "vintages"],
          properties: {
            series: { $ref: "#/components/schemas/SeriesSummary" },
            count: { type: "integer", minimum: 0 },
            vintages: {
              type: "array",
              items: { $ref: "#/components/schemas/Vintage" },
            },
          },
        },
        ReleasePoint: {
          type: "object",
          required: ["published_at", "value"],
          properties: {
            published_at: { type: "string", format: "date-time" },
            value: { type: "number" },
          },
        },
        VintageSnapshot: {
          type: "object",
          required: [
            "published_at",
            "value",
            "delta_from_previous",
            "delta_from_first",
          ],
          properties: {
            published_at: { type: "string", format: "date-time" },
            value: { type: "number" },
            delta_from_previous: { type: ["number", "null"] },
            delta_from_first: { type: "number" },
          },
        },
        PeriodRevision: {
          type: "object",
          required: [
            "obs_date",
            "first_release",
            "latest_release",
            "total_delta",
            "pct_revision",
            "revision_count",
            "revised",
            "vintages",
          ],
          properties: {
            obs_date: { type: "string", format: "date" },
            first_release: { $ref: "#/components/schemas/ReleasePoint" },
            latest_release: { $ref: "#/components/schemas/ReleasePoint" },
            total_delta: { type: "number" },
            pct_revision: { type: ["number", "null"] },
            revision_count: { type: "integer", minimum: 0 },
            revised: { type: "boolean" },
            vintages: {
              type: "array",
              items: { $ref: "#/components/schemas/VintageSnapshot" },
            },
          },
        },
        RevisionSummary: {
          type: "object",
          required: [
            "period_count",
            "revised_period_count",
            "vintage_count",
            "total_revisions",
            "max_abs_delta",
            "mean_abs_delta",
          ],
          properties: {
            period_count: { type: "integer", minimum: 0 },
            revised_period_count: { type: "integer", minimum: 0 },
            vintage_count: { type: "integer", minimum: 0 },
            total_revisions: { type: "integer", minimum: 0 },
            max_abs_delta: { type: ["number", "null"] },
            mean_abs_delta: { type: ["number", "null"] },
          },
        },
        RevisionsResponse: {
          type: "object",
          required: [
            "series",
            "from",
            "to",
            "limit",
            "offset",
            "history_count",
            "vintages",
            "periods",
            "summary",
          ],
          properties: {
            series: { $ref: "#/components/schemas/SeriesSummary" },
            from: { type: ["string", "null"], format: "date" },
            to: { type: ["string", "null"], format: "date" },
            limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
            offset: { type: "integer", minimum: 0 },
            history_count: { type: "integer", minimum: 0 },
            vintages: {
              type: "array",
              items: { type: "string", format: "date-time" },
            },
            periods: {
              type: "array",
              items: { $ref: "#/components/schemas/PeriodRevision" },
            },
            summary: { $ref: "#/components/schemas/RevisionSummary" },
          },
        },
        ComparisonBasePoint: {
          type: "object",
          required: ["obs_date", "value"],
          properties: {
            obs_date: { type: "string", format: "date" },
            value: { type: "number" },
          },
        },
        AlignedComparisonRow: {
          type: "object",
          required: ["obs_date", "values"],
          properties: {
            obs_date: { type: "string", format: "date" },
            values: {
              type: "object",
              additionalProperties: { type: ["number", "null"] },
            },
          },
        },
        ComparisonSummary: {
          type: "object",
          required: [
            "series_count",
            "row_count",
            "first_obs",
            "last_obs",
            "overlap_count",
          ],
          properties: {
            series_count: { type: "integer", minimum: 2, maximum: 5 },
            row_count: { type: "integer", minimum: 0 },
            first_obs: { type: ["string", "null"], format: "date" },
            last_obs: { type: ["string", "null"], format: "date" },
            overlap_count: { type: "integer", minimum: 0 },
          },
        },
        CompareResponse: {
          type: "object",
          required: [
            "series",
            "as_of",
            "from",
            "to",
            "align",
            "normalize",
            "limit",
            "base",
            "count",
            "summary",
            "rows",
          ],
          properties: {
            series: {
              type: "array",
              items: { $ref: "#/components/schemas/SeriesSummary" },
            },
            as_of: { type: ["string", "null"] },
            from: { type: ["string", "null"], format: "date" },
            to: { type: ["string", "null"], format: "date" },
            align: { type: "string", enum: ["union", "intersection"] },
            normalize: { type: "string", enum: ["none", "index100"] },
            limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
            base: {
              type: "object",
              additionalProperties: {
                anyOf: [
                  { $ref: "#/components/schemas/ComparisonBasePoint" },
                  { type: "null" },
                ],
              },
            },
            count: { type: "integer", minimum: 0 },
            summary: { $ref: "#/components/schemas/ComparisonSummary" },
            rows: {
              type: "array",
              items: { $ref: "#/components/schemas/AlignedComparisonRow" },
            },
          },
        },
        ExportMetadata: {
          type: "object",
          required: [
            "format",
            "as_of",
            "from",
            "to",
            "history",
            "limit",
            "offset",
            "row_count",
            "exported_at",
          ],
          properties: {
            format: { type: "string", const: "json" },
            as_of: { type: ["string", "null"], format: "date-time" },
            from: { type: ["string", "null"], format: "date" },
            to: { type: ["string", "null"], format: "date" },
            history: { type: "boolean" },
            limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
            offset: { type: "integer", minimum: 0 },
            row_count: { type: "integer", minimum: 0 },
            exported_at: { type: "string", format: "date-time" },
          },
        },
        ExportJsonResponse: {
          type: "object",
          required: ["series", "export", "observations"],
          properties: {
            series: { $ref: "#/components/schemas/SeriesSummary" },
            export: { $ref: "#/components/schemas/ExportMetadata" },
            observations: {
              type: "array",
              items: { $ref: "#/components/schemas/Observation" },
            },
          },
        },
        ErrorResponse: {
          type: "object",
          required: ["error"],
          properties: {
            error: { type: "string" },
          },
        },
        RateLimitErrorResponse: {
          type: "object",
          required: ["error", "reason", "limit", "retry_after"],
          properties: {
            error: { type: "string" },
            reason: {
              type: "string",
              enum: ["burst", "daily_ip", "daily_global", "rate_limit"],
            },
            limit: { type: "integer" },
            retry_after: { type: "integer" },
          },
        },
        HealthResponse: {
          type: "object",
          required: ["status", "database"],
          properties: {
            status: { type: "string", enum: ["ok", "degraded"] },
            database: { type: "string", enum: ["up", "down", "unknown"] },
            time: { type: "string", format: "date-time" },
            error: { type: "string" },
          },
        },
        McpJsonRpcRequest: {
          type: "object",
          required: ["jsonrpc", "method"],
          properties: {
            jsonrpc: { type: "string", const: "2.0" },
            id: { type: ["string", "integer", "null"] },
            method: { type: "string" },
            params: { type: "object", additionalProperties: true },
          },
        },
        McpJsonRpcResponse: {
          type: "object",
          required: ["jsonrpc"],
          properties: {
            jsonrpc: { type: "string", const: "2.0" },
            id: { type: ["string", "integer", "null"] },
            result: { type: "object", additionalProperties: true },
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "integer" },
                message: { type: "string" },
                data: {},
              },
            },
          },
        },
      },
    },
  };
}
