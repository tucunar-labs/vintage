import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  alignSeriesObservations,
  parseCompareSeries,
} from "@/lib/multi-series";
import type { ObservationRecord, SeriesSummary } from "@/lib/types";

const mockGetDb = vi.fn();
const mockGuard = vi.fn();
const mockGetSeries = vi.fn();
const mockGetObservations = vi.fn();

vi.mock("@/lib/db", () => ({
  getDb: () => mockGetDb(),
}));

vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>();
  return {
    ...actual,
    guard: (...args: unknown[]) => mockGuard(...args),
  };
});

vi.mock("@/lib/queries", () => ({
  getSeries: (...args: unknown[]) => mockGetSeries(...args),
  getObservations: (...args: unknown[]) => mockGetObservations(...args),
  getObservationHistory: vi.fn(),
  getVintages: vi.fn(),
  listSeries: vi.fn(),
  searchSeries: vi.fn(),
}));

import { POST as mcpPost } from "@/app/api/mcp/route";
import { GET as apiIndexGet } from "@/app/api/route";
import { GET, OPTIONS } from "@/app/api/v1/compare/route";

function makeSeries(id: string): SeriesSummary {
  return {
    id,
    name: `Series ${id.toUpperCase()}`,
    source: "Banco Central de Chile",
    unit: "index",
    frequency: "monthly",
    metadata: { country: "CL" },
    observations: 3,
    vintages: 1,
    first_obs: "2024-01-01",
    last_obs: "2024-03-01",
    last_published_at: "2024-04-01T00:00:00.000Z",
  };
}

function makeObs(
  series_id: string,
  obs_date: string,
  value: number,
): ObservationRecord {
  return {
    series_id,
    obs_date,
    value,
    published_at: "2024-04-01T00:00:00.000Z",
    source_url: `https://example.test/${series_id}`,
  };
}

describe("parseCompareSeries", () => {
  it("parses 2 to 5 trimmed unique series ids", () => {
    expect(parseCompareSeries("ipc,imacec")).toEqual({
      ok: true,
      value: ["ipc", "imacec"],
    });
    expect(parseCompareSeries(" ipc , imacec , pib , tpm , uf , ")).toEqual({
      ok: true,
      value: ["ipc", "imacec", "pib", "tpm", "uf"],
    });
  });

  it("rejects missing, too few, too many, or duplicate ids", () => {
    expect(parseCompareSeries(null).ok).toBe(false);
    expect(parseCompareSeries("").ok).toBe(false);
    expect(parseCompareSeries("   ").ok).toBe(false);
    expect(parseCompareSeries("ipc").ok).toBe(false);
    expect(parseCompareSeries("ipc, ,").ok).toBe(false);
    expect(parseCompareSeries("a,b,c,d,e,f").ok).toBe(false);
    const dup = parseCompareSeries("ipc,imacec,ipc");
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.error).toContain("Duplicate series id: ipc");
    }
  });
});

describe("alignSeriesObservations", () => {
  it("aligns observations on the union of obs_date with nulls for gaps and sorts chronologically", () => {
    const result = alignSeriesObservations([
      {
        id: "ipc",
        observations: [
          { obs_date: "2024-03-01", value: 105 },
          { obs_date: "2024-01-01", value: 100 },
        ],
      },
      {
        id: "imacec",
        observations: [
          { obs_date: "2024-02-01", value: 200 },
          { obs_date: "2024-03-01", value: 210 },
        ],
      },
    ]);

    expect(result).toEqual({
      series_ids: ["ipc", "imacec"],
      mode: "union",
      normalize: "none",
      base: { ipc: null, imacec: null },
      rows: [
        { obs_date: "2024-01-01", values: { ipc: 100, imacec: null } },
        { obs_date: "2024-02-01", values: { ipc: null, imacec: 200 } },
        { obs_date: "2024-03-01", values: { ipc: 105, imacec: 210 } },
      ],
      summary: {
        series_count: 2,
        row_count: 3,
        first_obs: "2024-01-01",
        last_obs: "2024-03-01",
        overlap_count: 1,
      },
    });
  });

  it("aligns observations on the intersection of obs_date across multiple series", () => {
    const result = alignSeriesObservations(
      [
        {
          id: "a",
          observations: [
            { obs_date: "2024-01-01", value: 10 },
            { obs_date: "2024-02-01", value: 20 },
            { obs_date: "2024-03-01", value: 30 },
          ],
        },
        {
          id: "b",
          observations: [
            { obs_date: "2024-02-01", value: 50 },
            { obs_date: "2024-03-01", value: 75 },
            { obs_date: "2024-04-01", value: 100 },
          ],
        },
        {
          id: "c",
          observations: [
            { obs_date: "2024-02-01", value: 4 },
            { obs_date: "2024-04-01", value: 8 },
          ],
        },
      ],
      { mode: "intersection" },
    );

    expect(result.rows).toEqual([
      { obs_date: "2024-02-01", values: { a: 20, b: 50, c: 4 } },
    ]);
    expect(result.summary).toEqual({
      series_count: 3,
      row_count: 1,
      first_obs: "2024-02-01",
      last_obs: "2024-02-01",
      overlap_count: 1,
    });
  });

  it("returns empty rows when intersection is empty", () => {
    const result = alignSeriesObservations(
      [
        { id: "a", observations: [{ obs_date: "2024-01-01", value: 10 }] },
        { id: "b", observations: [{ obs_date: "2024-02-01", value: 20 }] },
      ],
      { mode: "intersection", normalize: "index100" },
    );

    expect(result).toEqual({
      series_ids: ["a", "b"],
      mode: "intersection",
      normalize: "index100",
      base: { a: null, b: null },
      rows: [],
      summary: {
        series_count: 2,
        row_count: 0,
        first_obs: null,
        last_obs: null,
        overlap_count: 0,
      },
    });
  });

  it("rebases each series to 100 at its first non-null aligned point (union)", () => {
    const result = alignSeriesObservations(
      [
        {
          id: "ipc",
          observations: [
            { obs_date: "2024-01-01", value: 200 },
            { obs_date: "2024-02-01", value: 210 },
            { obs_date: "2024-03-01", value: 250 },
          ],
        },
        {
          id: "imacec",
          observations: [
            { obs_date: "2024-02-01", value: 80 },
            { obs_date: "2024-03-01", value: 100 },
          ],
        },
      ],
      { mode: "union", normalize: "index100" },
    );

    expect(result.base).toEqual({
      ipc: { obs_date: "2024-01-01", value: 200 },
      imacec: { obs_date: "2024-02-01", value: 80 },
    });
    expect(result.rows).toEqual([
      { obs_date: "2024-01-01", values: { ipc: 100, imacec: null } },
      { obs_date: "2024-02-01", values: { ipc: 105, imacec: 100 } },
      { obs_date: "2024-03-01", values: { ipc: 125, imacec: 125 } },
    ]);
    expect(result.summary.overlap_count).toBe(2);
  });

  it("uses the first aligned point for index100 when mode is intersection", () => {
    const result = alignSeriesObservations(
      [
        {
          id: "ipc",
          observations: [
            { obs_date: "2024-01-01", value: 100 },
            { obs_date: "2024-02-01", value: 200 },
            { obs_date: "2024-03-01", value: 210 },
          ],
        },
        {
          id: "imacec",
          observations: [
            { obs_date: "2024-02-01", value: 80 },
            { obs_date: "2024-03-01", value: 100 },
          ],
        },
      ],
      { mode: "intersection", normalize: "index100" },
    );

    expect(result.base).toEqual({
      ipc: { obs_date: "2024-02-01", value: 200 },
      imacec: { obs_date: "2024-02-01", value: 80 },
    });
    expect(result.rows).toEqual([
      { obs_date: "2024-02-01", values: { ipc: 100, imacec: 100 } },
      { obs_date: "2024-03-01", values: { ipc: 105, imacec: 125 } },
    ]);
  });

  it("handles zero base values safely under index100 normalization", () => {
    const result = alignSeriesObservations(
      [
        {
          id: "zero_start",
          observations: [
            { obs_date: "2024-01-01", value: 0 },
            { obs_date: "2024-02-01", value: 5 },
          ],
        },
        {
          id: "normal",
          observations: [
            { obs_date: "2024-01-01", value: 3 },
            { obs_date: "2024-02-01", value: 4 },
          ],
        },
      ],
      { normalize: "index100" },
    );

    expect(result.base).toEqual({
      zero_start: null,
      normal: { obs_date: "2024-01-01", value: 3 },
    });
    expect(result.rows).toEqual([
      { obs_date: "2024-01-01", values: { zero_start: null, normal: 100 } },
      {
        obs_date: "2024-02-01",
        values: { zero_start: null, normal: 133.333333 },
      },
    ]);
    // overlap_count reflects raw aligned observations present in all series
    expect(result.summary.overlap_count).toBe(2);
  });

  it("handles empty series alongside populated series and last-write-wins duplicates", () => {
    const result = alignSeriesObservations(
      [
        {
          id: "ipc",
          observations: [
            { obs_date: "2024-01-01", value: 100 },
            { obs_date: "2024-01-01", value: 102 },
          ],
        },
        { id: "empty", observations: [] },
      ],
      { mode: "union", normalize: "index100" },
    );

    expect(result.base).toEqual({
      ipc: { obs_date: "2024-01-01", value: 102 },
      empty: null,
    });
    expect(result.rows).toEqual([
      { obs_date: "2024-01-01", values: { ipc: 100, empty: null } },
    ]);
    expect(result.summary.overlap_count).toBe(0);
  });

  it("normalizes -0 to 0 when rounding under index100", () => {
    const result = alignSeriesObservations(
      [
        {
          id: "a",
          observations: [
            { obs_date: "2024-01-01", value: -10 },
            { obs_date: "2024-02-01", value: 0 },
          ],
        },
        {
          id: "b",
          observations: [
            { obs_date: "2024-01-01", value: 10 },
            { obs_date: "2024-02-01", value: 10 },
          ],
        },
      ],
      { normalize: "index100" },
    );

    expect(Object.is(result.rows[1].values.a, 0)).toBe(true);
    expect(result.rows[0].values.a).toBe(100);
  });

  it("accepts up to 5 series and rejects invalid counts, duplicates, or modes", () => {
    const five = alignSeriesObservations([
      { id: "s1", observations: [{ obs_date: "2024-01-01", value: 1 }] },
      { id: "s2", observations: [{ obs_date: "2024-01-01", value: 2 }] },
      { id: "s3", observations: [{ obs_date: "2024-01-01", value: 3 }] },
      { id: "s4", observations: [{ obs_date: "2024-01-01", value: 4 }] },
      { id: "s5", observations: [{ obs_date: "2024-01-01", value: 5 }] },
    ]);
    expect(five.summary.series_count).toBe(5);
    expect(five.rows[0].values).toEqual({ s1: 1, s2: 2, s3: 3, s4: 4, s5: 5 });

    expect(() =>
      alignSeriesObservations([
        { id: "s1", observations: [{ obs_date: "2024-01-01", value: 1 }] },
      ]),
    ).toThrow(/between 2 and 5/);

    expect(() =>
      alignSeriesObservations([
        { id: "s1", observations: [] },
        { id: "s2", observations: [] },
        { id: "s3", observations: [] },
        { id: "s4", observations: [] },
        { id: "s5", observations: [] },
        { id: "s6", observations: [] },
      ]),
    ).toThrow(/between 2 and 5/);

    expect(() =>
      alignSeriesObservations([
        { id: "dup", observations: [] },
        { id: "dup", observations: [] },
      ]),
    ).toThrow(/Duplicate series id/);

    expect(() =>
      alignSeriesObservations([
        { id: "  ", observations: [] },
        { id: "b", observations: [] },
      ]),
    ).toThrow(/non-empty/);

    expect(() =>
      alignSeriesObservations(
        [
          { id: "a", observations: [] },
          { id: "b", observations: [] },
        ],
        { mode: "outer" as "union" },
      ),
    ).toThrow(/Invalid align mode/);

    expect(() =>
      alignSeriesObservations(
        [
          { id: "a", observations: [] },
          { id: "b", observations: [] },
        ],
        { normalize: "zscore" as "none" },
      ),
    ).toThrow(/Invalid normalize mode/);
  });
});

describe("GET /api/v1/compare", () => {
  const fakeSql = { tag: "fake-sql" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockReturnValue(fakeSql);
    mockGuard.mockResolvedValue(null);
    mockGetSeries.mockImplementation(async (_sql: unknown, id: string) =>
      makeSeries(id),
    );
    mockGetObservations.mockImplementation(
      async (_sql: unknown, query: { seriesId: string }) => {
        if (query.seriesId === "ipc") {
          return [
            makeObs("ipc", "2024-01-01", 100),
            makeObs("ipc", "2024-02-01", 110),
          ];
        }
        if (query.seriesId === "imacec") {
          return [
            makeObs("imacec", "2024-01-01", 50),
            makeObs("imacec", "2024-03-01", 60),
          ];
        }
        return [makeObs(query.seriesId, "2024-01-01", 200)];
      },
    );
  });

  it("returns 200 with aligned series, forwards query params, and applies index100 normalization", async () => {
    const request = new Request(
      "https://vintage.test/api/v1/compare?series=ipc,imacec&as_of=2024-05-01&from=2024-01-01&to=2024-12-31&normalize=index100&limit=500",
    );
    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("no-store");

    expect(mockGuard).toHaveBeenCalledWith(request, fakeSql, "compare");
    expect(mockGetSeries).toHaveBeenCalledWith(fakeSql, "ipc");
    expect(mockGetSeries).toHaveBeenCalledWith(fakeSql, "imacec");
    expect(mockGetObservations).toHaveBeenCalledWith(fakeSql, {
      seriesId: "ipc",
      from: "2024-01-01",
      to: "2024-12-31",
      asOf: "2024-05-01",
      limit: 500,
      offset: 0,
    });
    expect(mockGetObservations).toHaveBeenCalledWith(fakeSql, {
      seriesId: "imacec",
      from: "2024-01-01",
      to: "2024-12-31",
      asOf: "2024-05-01",
      limit: 500,
      offset: 0,
    });

    const body = await response.json();
    expect(body.series.map((s: SeriesSummary) => s.id)).toEqual([
      "ipc",
      "imacec",
    ]);
    expect(body.as_of).toBe("2024-05-01");
    expect(body.from).toBe("2024-01-01");
    expect(body.to).toBe("2024-12-31");
    expect(body.align).toBe("union");
    expect(body.normalize).toBe("index100");
    expect(body.limit).toBe(500);
    expect(body.base).toEqual({
      ipc: { obs_date: "2024-01-01", value: 100 },
      imacec: { obs_date: "2024-01-01", value: 50 },
    });
    expect(body.count).toBe(3);
    expect(body.rows).toEqual([
      { obs_date: "2024-01-01", values: { ipc: 100, imacec: 100 } },
      { obs_date: "2024-02-01", values: { ipc: 110, imacec: null } },
      { obs_date: "2024-03-01", values: { ipc: null, imacec: 120 } },
    ]);
    expect(body.summary).toEqual({
      series_count: 2,
      row_count: 3,
      first_obs: "2024-01-01",
      last_obs: "2024-03-01",
      overlap_count: 1,
    });
  });

  it("supports align=intersection and defaults normalize to none", async () => {
    const request = new Request(
      "https://vintage.test/api/v1/compare?series=ipc,imacec&align=intersection",
    );
    const response = await GET(request);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.align).toBe("intersection");
    expect(body.normalize).toBe("none");
    expect(body.limit).toBe(1_000);
    expect(body.as_of).toBeNull();
    expect(body.base).toEqual({ ipc: null, imacec: null });
    expect(body.rows).toEqual([
      { obs_date: "2024-01-01", values: { ipc: 100, imacec: 50 } },
    ]);
  });

  it("returns guard response directly when rate limited", async () => {
    mockGuard.mockResolvedValue(
      new Response(JSON.stringify({ error: "too many" }), { status: 429 }),
    );
    const response = await GET(
      new Request("https://vintage.test/api/v1/compare?series=ipc,imacec"),
    );

    expect(response.status).toBe(429);
    expect(mockGetSeries).not.toHaveBeenCalled();
    expect(mockGetObservations).not.toHaveBeenCalled();
  });

  it("returns 404 when any requested series does not exist", async () => {
    mockGetSeries.mockImplementation(async (_sql: unknown, id: string) =>
      id === "missing" ? null : makeSeries(id),
    );
    const response = await GET(
      new Request("https://vintage.test/api/v1/compare?series=ipc,missing"),
    );

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body.error).toBe("Unknown series: missing");
    expect(mockGetObservations).not.toHaveBeenCalled();
  });

  it("returns 200 CSV attachment when format=csv and empty cells for nulls", async () => {
    const response = await GET(
      new Request(
        "https://vintage.test/api/v1/compare?series=ipc,imacec&as_of=2024-05-01&format=csv",
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="vintage-compare-ipc-imacec-as-of-2024-05-01.csv"',
    );
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const text = await response.text();
    expect(text).toBe(
      "obs_date,ipc,imacec\n2024-01-01,100,50\n2024-02-01,110,\n2024-03-01,,60\n",
    );
  });

  it("sets attachment header when format=json is explicitly requested", async () => {
    const response = await GET(
      new Request(
        "https://vintage.test/api/v1/compare?series=ipc,imacec&format=json",
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="vintage-compare-ipc-imacec.json"',
    );
    const body = await response.json();
    expect(body.count).toBe(3);
  });

  it("returns 400 on invalid query parameters", async () => {
    const cases = [
      "https://vintage.test/api/v1/compare",
      "https://vintage.test/api/v1/compare?series=ipc",
      "https://vintage.test/api/v1/compare?series=a,b,c,d,e,f",
      "https://vintage.test/api/v1/compare?series=ipc,ipc",
      "https://vintage.test/api/v1/compare?series=ipc,imacec&from=2024/01/01",
      "https://vintage.test/api/v1/compare?series=ipc,imacec&to=bad",
      "https://vintage.test/api/v1/compare?series=ipc,imacec&as_of=not-a-date",
      "https://vintage.test/api/v1/compare?series=ipc,imacec&align=left",
      "https://vintage.test/api/v1/compare?series=ipc,imacec&normalize=log",
      "https://vintage.test/api/v1/compare?series=ipc,imacec&limit=0",
      "https://vintage.test/api/v1/compare?series=ipc,imacec&format=xml",
    ];

    for (const url of cases) {
      const response = await GET(new Request(url));
      expect(response.status, `expected 400 for ${url}`).toBe(400);
    }
    expect(mockGetSeries).not.toHaveBeenCalled();
  });

  it("returns 500 when the database throws", async () => {
    mockGetDb.mockImplementation(() => {
      throw new Error("DATABASE_URL is not set");
    });
    const response = await GET(
      new Request("https://vintage.test/api/v1/compare?series=ipc,imacec"),
    );

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe("DATABASE_URL is not set");
  });

  it("exports OPTIONS handler with CORS headers", () => {
    const response = OPTIONS();
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("registers /api/v1/compare in the /api index", async () => {
    const response = await apiIndexGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    const paths = body.endpoints.map((ep: { path: string }) => ep.path);
    expect(paths).toContain("/api/v1/compare");
  });
});

async function callMcp(body: Record<string, unknown>) {
  const request = new Request("https://vintage.test/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
  });
  const response = await mcpPost(request);
  const contentType = response.headers.get("content-type") ?? "";
  const raw = await response.text();
  const payload = contentType.includes("text/event-stream")
    ? JSON.parse(
        raw
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => line.slice(6))
          .join("\n"),
      )
    : JSON.parse(raw);
  return { response, payload };
}

describe("MCP compare_series tool and API index", () => {
  const fakeSql = { tag: "fake-sql" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockReturnValue(fakeSql);
    mockGuard.mockResolvedValue(null);
    mockGetSeries.mockImplementation(async (_sql: unknown, id: string) =>
      makeSeries(id),
    );
    mockGetObservations.mockImplementation(
      async (_sql: unknown, query: { seriesId: string }) => {
        if (query.seriesId === "ipc") {
          return [
            makeObs("ipc", "2024-01-01", 100),
            makeObs("ipc", "2024-02-01", 110),
          ];
        }
        if (query.seriesId === "imacec") {
          return [
            makeObs("imacec", "2024-01-01", 50),
            makeObs("imacec", "2024-03-01", 60),
          ];
        }
        return [makeObs(query.seriesId, "2024-01-01", 200)];
      },
    );
  });

  it("registers compare_series in /api mcp_tools index", async () => {
    const response = await apiIndexGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mcp_tools).toContain("compare_series");
  });

  it("exposes compare_series in MCP tools/list", async () => {
    const { response, payload } = await callMcp({ method: "tools/list" });
    expect(response.status).toBe(200);
    const names = payload.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("compare_series");
  });

  it("aligns series, forwards params, and applies index100 normalization", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "compare_series",
        arguments: {
          series: ["ipc", "imacec"],
          as_of: "2024-05-01",
          from: "2024-01-01",
          to: "2024-12-31",
          align: "union",
          normalize: "index100",
          limit: 500,
        },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).not.toBe(true);
    expect(mockGetSeries).toHaveBeenCalledWith(fakeSql, "ipc");
    expect(mockGetSeries).toHaveBeenCalledWith(fakeSql, "imacec");
    expect(mockGetObservations).toHaveBeenCalledWith(fakeSql, {
      seriesId: "ipc",
      from: "2024-01-01",
      to: "2024-12-31",
      asOf: "2024-05-01",
      limit: 500,
      offset: 0,
    });
    expect(mockGetObservations).toHaveBeenCalledWith(fakeSql, {
      seriesId: "imacec",
      from: "2024-01-01",
      to: "2024-12-31",
      asOf: "2024-05-01",
      limit: 500,
      offset: 0,
    });

    const data = JSON.parse(payload.result.content[0].text);
    expect(data.series.map((s: SeriesSummary) => s.id)).toEqual([
      "ipc",
      "imacec",
    ]);
    expect(data.as_of).toBe("2024-05-01");
    expect(data.from).toBe("2024-01-01");
    expect(data.to).toBe("2024-12-31");
    expect(data.align).toBe("union");
    expect(data.normalize).toBe("index100");
    expect(data.limit).toBe(500);
    expect(data.base).toEqual({
      ipc: { obs_date: "2024-01-01", value: 100 },
      imacec: { obs_date: "2024-01-01", value: 50 },
    });
    expect(data.count).toBe(3);
    expect(data.rows).toEqual([
      { obs_date: "2024-01-01", values: { ipc: 100, imacec: 100 } },
      { obs_date: "2024-02-01", values: { ipc: 110, imacec: null } },
      { obs_date: "2024-03-01", values: { ipc: null, imacec: 120 } },
    ]);
    expect(data.summary).toEqual({
      series_count: 2,
      row_count: 3,
      first_obs: "2024-01-01",
      last_obs: "2024-03-01",
      overlap_count: 1,
    });
  });

  it("supports align=intersection and defaults normalize=none and limit=1000", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "compare_series",
        arguments: {
          series: ["ipc", "imacec"],
          align: "intersection",
        },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).not.toBe(true);
    expect(mockGetObservations).toHaveBeenCalledWith(fakeSql, {
      seriesId: "ipc",
      from: null,
      to: null,
      asOf: null,
      limit: 1_000,
      offset: 0,
    });

    const data = JSON.parse(payload.result.content[0].text);
    expect(data.align).toBe("intersection");
    expect(data.normalize).toBe("none");
    expect(data.limit).toBe(1_000);
    expect(data.as_of).toBeNull();
    expect(data.base).toEqual({ ipc: null, imacec: null });
    expect(data.rows).toEqual([
      { obs_date: "2024-01-01", values: { ipc: 100, imacec: 50 } },
    ]);
  });

  it("returns isError for unknown series", async () => {
    mockGetSeries.mockImplementation(async (_sql: unknown, id: string) =>
      id === "missing" ? null : makeSeries(id),
    );
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "compare_series",
        arguments: { series: ["ipc", "missing"] },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).toBe(true);
    expect(payload.result.content[0].text).toBe("Unknown series: missing");
    expect(mockGetObservations).not.toHaveBeenCalled();
  });

  it("rejects invalid series count, duplicates, dates, align, and normalize", async () => {
    const cases: Array<{ args: Record<string, unknown>; match: RegExp }> = [
      { args: { series: ["ipc"] }, match: /between 2 and 5/ },
      {
        args: { series: ["s1", "s2", "s3", "s4", "s5", "s6"] },
        match: /between 2 and 5/,
      },
      { args: { series: ["ipc", "ipc"] }, match: /Duplicate series id: ipc/ },
      {
        args: { series: ["ipc", "imacec"], from: "2024/01/01" },
        match: /YYYY-MM-DD/,
      },
      {
        args: { series: ["ipc", "imacec"], to: "bad-date" },
        match: /YYYY-MM-DD/,
      },
      {
        args: { series: ["ipc", "imacec"], as_of: "not-a-date" },
        match: /Invalid as_of|Invalid date/i,
      },
      {
        args: { series: ["ipc", "imacec"], align: "outer" },
        match: /align|enum|union/i,
      },
      {
        args: { series: ["ipc", "imacec"], normalize: "zscore" },
        match: /normalize|enum|index100/i,
      },
    ];

    for (const tc of cases) {
      const { response, payload } = await callMcp({
        method: "tools/call",
        params: {
          name: "compare_series",
          arguments: tc.args,
        },
      });
      expect(response.status).toBe(200);
      expect(
        payload.result.isError,
        `expected isError for ${JSON.stringify(tc.args)}`,
      ).toBe(true);
      expect(payload.result.content[0].text).toMatch(tc.match);
    }
    expect(mockGetSeries).not.toHaveBeenCalled();
    expect(mockGetObservations).not.toHaveBeenCalled();
  });

  it("returns isError when the database throws", async () => {
    mockGetDb.mockImplementation(() => {
      throw new Error("DATABASE_URL is not set");
    });
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "compare_series",
        arguments: { series: ["ipc", "imacec"] },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).toBe(true);
    expect(payload.result.content[0].text).toBe("DATABASE_URL is not set");
  });
});
