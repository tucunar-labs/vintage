import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildRevisionMatrix } from "@/lib/revisions";
import type { ObservationRecord, SeriesSummary } from "@/lib/types";

const mockGetDb = vi.fn();
const mockGuard = vi.fn();
const mockGetSeries = vi.fn();
const mockGetObservationHistory = vi.fn();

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
  getObservationHistory: (...args: unknown[]) =>
    mockGetObservationHistory(...args),
  getObservations: vi.fn(),
  getVintages: vi.fn(),
  listSeries: vi.fn(),
  searchSeries: vi.fn(),
}));

import { GET as apiIndexGet } from "@/app/api/route";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { GET, OPTIONS } from "@/app/api/series/[id]/revisions/route";

const SAMPLE_SERIES: SeriesSummary = {
  id: "pib",
  name: "PIB trimestral",
  source: "Banco Central de Chile",
  unit: "miles de millones CLP",
  frequency: "quarterly",
  metadata: { country: "CL" },
  observations: 4,
  vintages: 3,
  first_obs: "2024-01-01",
  last_obs: "2024-04-01",
  last_published_at: "2024-08-18T00:00:00.000Z",
};

describe("buildRevisionMatrix", () => {
  it("returns an empty matrix when history is empty", () => {
    expect(buildRevisionMatrix([])).toEqual({
      vintages: [],
      periods: [],
      summary: {
        period_count: 0,
        revised_period_count: 0,
        vintage_count: 0,
        total_revisions: 0,
        max_abs_delta: null,
        mean_abs_delta: null,
      },
    });
  });

  it("computes releases, deltas, pct_revision, and summary for revised and unrevised periods", () => {
    const history: ObservationRecord[] = [
      {
        series_id: "pib",
        obs_date: "2024-01-01",
        value: 100,
        published_at: "2024-05-18T00:00:00.000Z",
        source_url: null,
      },
      {
        series_id: "pib",
        obs_date: "2024-01-01",
        value: 100,
        published_at: "2024-06-18T00:00:00.000Z",
        source_url: null,
      },
      {
        series_id: "pib",
        obs_date: "2024-01-01",
        value: 105,
        published_at: "2024-08-18T00:00:00.000Z",
        source_url: null,
      },
      {
        series_id: "pib",
        obs_date: "2024-04-01",
        value: 200,
        published_at: "2024-08-18T00:00:00.000Z",
        source_url: null,
      },
    ];

    const matrix = buildRevisionMatrix(history);

    expect(matrix.vintages).toEqual([
      "2024-05-18T00:00:00.000Z",
      "2024-06-18T00:00:00.000Z",
      "2024-08-18T00:00:00.000Z",
    ]);

    expect(matrix.periods).toHaveLength(2);
    expect(matrix.periods[0]).toEqual({
      obs_date: "2024-01-01",
      first_release: {
        published_at: "2024-05-18T00:00:00.000Z",
        value: 100,
      },
      latest_release: {
        published_at: "2024-08-18T00:00:00.000Z",
        value: 105,
      },
      total_delta: 5,
      pct_revision: 5,
      revision_count: 1,
      revised: true,
      vintages: [
        {
          published_at: "2024-05-18T00:00:00.000Z",
          value: 100,
          delta_from_previous: null,
          delta_from_first: 0,
        },
        {
          published_at: "2024-06-18T00:00:00.000Z",
          value: 100,
          delta_from_previous: 0,
          delta_from_first: 0,
        },
        {
          published_at: "2024-08-18T00:00:00.000Z",
          value: 105,
          delta_from_previous: 5,
          delta_from_first: 5,
        },
      ],
    });

    expect(matrix.periods[1]).toEqual({
      obs_date: "2024-04-01",
      first_release: {
        published_at: "2024-08-18T00:00:00.000Z",
        value: 200,
      },
      latest_release: {
        published_at: "2024-08-18T00:00:00.000Z",
        value: 200,
      },
      total_delta: 0,
      pct_revision: 0,
      revision_count: 0,
      revised: false,
      vintages: [
        {
          published_at: "2024-08-18T00:00:00.000Z",
          value: 200,
          delta_from_previous: null,
          delta_from_first: 0,
        },
      ],
    });

    expect(matrix.summary).toEqual({
      period_count: 2,
      revised_period_count: 1,
      vintage_count: 3,
      total_revisions: 1,
      max_abs_delta: 5,
      mean_abs_delta: 2.5,
    });
  });

  it("sorts unsorted input and normalizes equivalent ISO timestamps", () => {
    const matrix = buildRevisionMatrix([
      {
        obs_date: "2024-02-01",
        value: 12,
        published_at: "2024-04-01T00:00:00Z",
      },
      {
        obs_date: "2024-01-01",
        value: 10,
        published_at: "2024-03-01T00:00:00.000Z",
      },
      {
        obs_date: "2024-02-01",
        value: 10,
        published_at: "2024-03-01T00:00:00Z",
      },
      {
        obs_date: "2024-01-01",
        value: 11,
        published_at: "2024-04-01T00:00:00.000Z",
      },
      // Duplicate normalized timestamp for 2024-01-01: last write wins.
      {
        obs_date: "2024-01-01",
        value: 11.5,
        published_at: "2024-04-01T00:00:00Z",
      },
    ]);

    expect(matrix.vintages).toEqual([
      "2024-03-01T00:00:00.000Z",
      "2024-04-01T00:00:00.000Z",
    ]);
    expect(matrix.periods.map((p) => p.obs_date)).toEqual([
      "2024-01-01",
      "2024-02-01",
    ]);
    expect(matrix.periods[0].latest_release.value).toBe(11.5);
    expect(matrix.periods[0].total_delta).toBeCloseTo(1.5);
    expect(matrix.periods[0].pct_revision).toBeCloseTo(15);
    expect(matrix.periods[1].total_delta).toBe(2);
    expect(matrix.periods[1].pct_revision).toBeCloseTo(20);
    expect(matrix.summary.max_abs_delta).toBe(2);
    expect(matrix.summary.mean_abs_delta).toBeCloseTo(1.75);
  });

  it("handles zero and negative base values and round-trip revisions", () => {
    const matrix = buildRevisionMatrix([
      {
        obs_date: "2024-01-01",
        value: 0,
        published_at: "2024-02-01T00:00:00.000Z",
      },
      {
        obs_date: "2024-01-01",
        value: 0.2,
        published_at: "2024-03-01T00:00:00.000Z",
      },
      {
        obs_date: "2024-02-01",
        value: -0.5,
        published_at: "2024-03-01T00:00:00.000Z",
      },
      {
        obs_date: "2024-02-01",
        value: -0.3,
        published_at: "2024-04-01T00:00:00.000Z",
      },
      {
        obs_date: "2024-03-01",
        value: 10,
        published_at: "2024-04-01T00:00:00.000Z",
      },
      {
        obs_date: "2024-03-01",
        value: 12,
        published_at: "2024-05-01T00:00:00.000Z",
      },
      {
        obs_date: "2024-03-01",
        value: 10,
        published_at: "2024-06-01T00:00:00.000Z",
      },
    ]);

    expect(matrix.periods[0].total_delta).toBeCloseTo(0.2);
    expect(matrix.periods[0].pct_revision).toBeNull();

    // Negative first release: -0.5 -> -0.3 is an upward move of +0.2 (+40%).
    expect(matrix.periods[1].total_delta).toBeCloseTo(0.2);
    expect(matrix.periods[1].pct_revision).toBeCloseTo(40);

    // Round-trip revision: net delta is 0, but it was revised twice.
    expect(matrix.periods[2].total_delta).toBe(0);
    expect(matrix.periods[2].pct_revision).toBe(0);
    expect(matrix.periods[2].revision_count).toBe(2);
    expect(matrix.periods[2].revised).toBe(true);
    expect(matrix.periods[2].vintages.map((v) => v.delta_from_previous)).toEqual([
      null,
      2,
      -2,
    ]);

    expect(matrix.summary).toMatchObject({
      period_count: 3,
      revised_period_count: 3,
      vintage_count: 5,
      total_revisions: 4,
    });
  });
});

describe("GET /api/series/[id]/revisions", () => {
  const fakeSql = { tag: "fake-sql" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockReturnValue(fakeSql);
    mockGuard.mockResolvedValue(null);
    mockGetSeries.mockResolvedValue(SAMPLE_SERIES);
    mockGetObservationHistory.mockResolvedValue([
      {
        series_id: "pib",
        obs_date: "2024-01-01",
        value: 100,
        published_at: "2024-05-18T00:00:00.000Z",
        source_url: "https://example.test/pib",
      },
      {
        series_id: "pib",
        obs_date: "2024-01-01",
        value: 102,
        published_at: "2024-08-18T00:00:00.000Z",
        source_url: "https://example.test/pib",
      },
    ]);
  });

  it("returns 200 with revision matrix and forwards query params", async () => {
    const request = new Request(
      "https://vintage.test/api/series/pib/revisions?from=2024-01-01&to=2024-12-31&limit=250&offset=10",
    );
    const response = await GET(request, { params: Promise.resolve({ id: "pib" }) });

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("no-store");

    expect(mockGuard).toHaveBeenCalledWith(request, fakeSql, "revisions");
    expect(mockGetSeries).toHaveBeenCalledWith(fakeSql, "pib");
    expect(mockGetObservationHistory).toHaveBeenCalledWith(fakeSql, {
      seriesId: "pib",
      from: "2024-01-01",
      to: "2024-12-31",
      limit: 250,
      offset: 10,
    });

    const body = await response.json();
    expect(body.series).toEqual(SAMPLE_SERIES);
    expect(body.from).toBe("2024-01-01");
    expect(body.to).toBe("2024-12-31");
    expect(body.limit).toBe(250);
    expect(body.offset).toBe(10);
    expect(body.history_count).toBe(2);
    expect(body.vintages).toEqual([
      "2024-05-18T00:00:00.000Z",
      "2024-08-18T00:00:00.000Z",
    ]);
    expect(body.periods).toHaveLength(1);
    expect(body.periods[0].total_delta).toBe(2);
    expect(body.periods[0].pct_revision).toBe(2);
    expect(body.periods[0].revision_count).toBe(1);
    expect(body.summary).toEqual({
      period_count: 1,
      revised_period_count: 1,
      vintage_count: 2,
      total_revisions: 1,
      max_abs_delta: 2,
      mean_abs_delta: 2,
    });
  });

  it("uses default limit and offset when omitted", async () => {
    const request = new Request("https://vintage.test/api/series/pib/revisions");
    const response = await GET(request, { params: Promise.resolve({ id: "pib" }) });

    expect(response.status).toBe(200);
    expect(mockGetObservationHistory).toHaveBeenCalledWith(fakeSql, {
      seriesId: "pib",
      from: null,
      to: null,
      limit: 5_000,
      offset: 0,
    });
  });

  it("returns guard response directly when rate limited", async () => {
    const rateLimited = new Response(JSON.stringify({ error: "too many" }), {
      status: 429,
    });
    mockGuard.mockResolvedValue(rateLimited);

    const request = new Request("https://vintage.test/api/series/pib/revisions");
    const response = await GET(request, { params: Promise.resolve({ id: "pib" }) });

    expect(response.status).toBe(429);
    expect(mockGetSeries).not.toHaveBeenCalled();
    expect(mockGetObservationHistory).not.toHaveBeenCalled();
  });

  it("returns 404 when the series does not exist", async () => {
    mockGetSeries.mockResolvedValue(null);

    const request = new Request("https://vintage.test/api/series/missing/revisions");
    const response = await GET(request, {
      params: Promise.resolve({ id: "missing" }),
    });

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body.error).toBe("Unknown series: missing");
    expect(mockGetObservationHistory).not.toHaveBeenCalled();
  });

  it("returns 400 on invalid from/to dates, limit, or offset", async () => {
    const cases = [
      "https://vintage.test/api/series/pib/revisions?from=2024/01/01",
      "https://vintage.test/api/series/pib/revisions?to=bad-date",
      "https://vintage.test/api/series/pib/revisions?limit=0",
      "https://vintage.test/api/series/pib/revisions?offset=-1",
    ];

    for (const url of cases) {
      const response = await GET(new Request(url), {
        params: Promise.resolve({ id: "pib" }),
      });
      expect(response.status).toBe(400);
    }
    expect(mockGetSeries).not.toHaveBeenCalled();
  });

  it("returns 500 when the database throws", async () => {
    mockGetDb.mockImplementation(() => {
      throw new Error("DATABASE_URL is not set");
    });

    const request = new Request("https://vintage.test/api/series/pib/revisions");
    const response = await GET(request, { params: Promise.resolve({ id: "pib" }) });

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe("DATABASE_URL is not set");
  });

  it("exports OPTIONS handler with CORS headers", () => {
    const response = OPTIONS();
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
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

describe("MCP get_revisions tool and API index", () => {
  const fakeSql = { tag: "fake-sql" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockReturnValue(fakeSql);
    mockGuard.mockResolvedValue(null);
    mockGetSeries.mockResolvedValue(SAMPLE_SERIES);
    mockGetObservationHistory.mockResolvedValue([
      {
        series_id: "pib",
        obs_date: "2024-01-01",
        value: 100,
        published_at: "2024-05-18T00:00:00.000Z",
        source_url: "https://example.test/pib",
      },
      {
        series_id: "pib",
        obs_date: "2024-01-01",
        value: 102,
        published_at: "2024-08-18T00:00:00.000Z",
        source_url: "https://example.test/pib",
      },
    ]);
  });

  it("registers get_revisions in /api mcp_tools index", async () => {
    const response = await apiIndexGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mcp_tools).toContain("get_revisions");
  });

  it("exposes get_revisions in MCP tools/list", async () => {
    const { response, payload } = await callMcp({ method: "tools/list" });
    expect(response.status).toBe(200);
    const names = payload.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("get_revisions");
  });

  it("returns revision matrix and forwards optional params", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "get_revisions",
        arguments: {
          series_id: "pib",
          from: "2024-01-01",
          to: "2024-12-31",
          limit: 250,
          offset: 10,
        },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).not.toBe(true);
    expect(mockGetSeries).toHaveBeenCalledWith(fakeSql, "pib");
    expect(mockGetObservationHistory).toHaveBeenCalledWith(fakeSql, {
      seriesId: "pib",
      from: "2024-01-01",
      to: "2024-12-31",
      limit: 250,
      offset: 10,
    });

    const data = JSON.parse(payload.result.content[0].text);
    expect(data.series_id).toBe("pib");
    expect(data.unit).toBe(SAMPLE_SERIES.unit);
    expect(data.from).toBe("2024-01-01");
    expect(data.to).toBe("2024-12-31");
    expect(data.limit).toBe(250);
    expect(data.offset).toBe(10);
    expect(data.history_count).toBe(2);
    expect(data.vintages).toEqual([
      "2024-05-18T00:00:00.000Z",
      "2024-08-18T00:00:00.000Z",
    ]);
    expect(data.periods[0].total_delta).toBe(2);
    expect(data.summary.total_revisions).toBe(1);
  });

  it("uses default limit and offset when omitted", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "get_revisions",
        arguments: { series_id: "pib" },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).not.toBe(true);
    expect(mockGetObservationHistory).toHaveBeenCalledWith(fakeSql, {
      seriesId: "pib",
      from: null,
      to: null,
      limit: 5_000,
      offset: 0,
    });
  });

  it("returns isError for unknown series", async () => {
    mockGetSeries.mockResolvedValue(null);
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "get_revisions",
        arguments: { series_id: "missing" },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).toBe(true);
    expect(payload.result.content[0].text).toBe("Unknown series: missing");
    expect(mockGetObservationHistory).not.toHaveBeenCalled();
  });

  it("rejects invalid from/to date formats", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "get_revisions",
        arguments: { series_id: "pib", from: "2024/01/01" },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).toBe(true);
    expect(payload.result.content[0].text).toContain("YYYY-MM-DD");
    expect(mockGetObservationHistory).not.toHaveBeenCalled();
  });
});
