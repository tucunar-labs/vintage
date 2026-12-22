import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildExportFilename,
  buildExportHeaders,
  buildExportJsonPayload,
  formatObservationsCsv,
  isValidIsoDate,
  parseExportParams,
} from "@/lib/export";
import type { ObservationRecord, SeriesSummary } from "@/lib/types";

const mockGetSeries = vi.fn();
const mockGetObservations = vi.fn();
const mockGetObservationHistory = vi.fn();

vi.mock("@/lib/db", () => ({
  getDb: () => null,
}));

vi.mock("@/lib/queries", () => ({
  getSeries: (...args: unknown[]) => mockGetSeries(...args),
  getObservations: (...args: unknown[]) => mockGetObservations(...args),
  getObservationHistory: (...args: unknown[]) => mockGetObservationHistory(...args),
}));

const { GET } = await import("@/app/api/v1/series/[id]/export/route");

const sampleSeries: SeriesSummary = {
  id: "ipc",
  name: "IPC, variación mensual",
  source: "INE (vía Banco Central de Chile)",
  unit: "% variación mensual",
  frequency: "monthly",
  metadata: { country: "CL", institution: "INE" },
  observations: 2,
  vintages: 2,
  first_obs: "2024-01-01",
  last_obs: "2024-02-01",
  last_published_at: "2024-03-08T00:00:00.000Z",
};

const sampleObservations: ObservationRecord[] = [
  {
    series_id: "ipc",
    obs_date: "2024-01-01",
    value: -0.2,
    published_at: "2024-02-05T00:00:00.000Z",
    source_url: 'https://example.test/ipc?note="prelim,v1"\nline2',
  },
  {
    series_id: "ipc",
    obs_date: "2024-02-01",
    value: 0.5,
    published_at: "2024-03-08T00:00:00.000Z",
    source_url: null,
  },
];

describe("isValidIsoDate", () => {
  it("accepts valid calendar dates and rejects rollovers", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2023-02-29")).toBe(false);
    expect(isValidIsoDate("2024-02-30")).toBe(false);
    expect(isValidIsoDate("2024-13-01")).toBe(false);
    expect(isValidIsoDate("2024-2-1")).toBe(false);
  });
});

describe("parseExportParams", () => {
  it("uses bulk export defaults", () => {
    const result = parseExportParams(new URLSearchParams());
    expect(result).toEqual({
      ok: true,
      value: {
        format: "json",
        asOfRaw: null,
        asOf: null,
        from: null,
        to: null,
        history: false,
        limit: 20_000,
        offset: 0,
      },
    });
  });

  it("parses case-insensitive CSV format and normalizes as_of", () => {
    const result = parseExportParams(
      new URLSearchParams(
        "format=CSV&as_of=2024-02-20&from=2024-01-01&to=2024-02-01&limit=50&offset=10",
      ),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        format: "csv",
        asOfRaw: "2024-02-20",
        asOf: "2024-02-20T23:59:59.999Z",
        from: "2024-01-01",
        to: "2024-02-01",
        history: false,
        limit: 50,
        offset: 10,
      },
    });
  });

  it("accepts full ISO timestamps for as_of and clamps limit", () => {
    const result = parseExportParams(
      new URLSearchParams("as_of=2024-02-20T12:30:00Z&limit=999999"),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.asOf).toBe("2024-02-20T12:30:00.000Z");
      expect(result.value.limit).toBe(20_000);
    }
  });

  it("rejects invalid formats, dates, ranges, and history+as_of", () => {
    expect(parseExportParams(new URLSearchParams("format=parquet")).ok).toBe(
      false,
    );
    expect(parseExportParams(new URLSearchParams("history=yes")).ok).toBe(false);
    expect(
      parseExportParams(new URLSearchParams("history=true&as_of=2024-02-20"))
        .ok,
    ).toBe(false);
    expect(parseExportParams(new URLSearchParams("as_of=2024-02-30")).ok).toBe(
      false,
    );
    expect(parseExportParams(new URLSearchParams("as_of=not-a-date")).ok).toBe(
      false,
    );
    expect(
      parseExportParams(new URLSearchParams("from=2024-05-01&to=2024-01-01")).ok,
    ).toBe(false);
    expect(parseExportParams(new URLSearchParams("from=2024-02-30")).ok).toBe(
      false,
    );
    expect(parseExportParams(new URLSearchParams("limit=0")).ok).toBe(false);
    expect(parseExportParams(new URLSearchParams("offset=-1")).ok).toBe(false);
  });
});

describe("buildExportFilename", () => {
  it("builds descriptive filenames for latest, as_of, and history exports", () => {
    expect(buildExportFilename("ipc", "csv")).toBe("vintage-ipc.csv");
    expect(
      buildExportFilename("ipc", "csv", { asOf: "2024-02-20T23:59:59.999Z" }),
    ).toBe("vintage-ipc-as-of-2024-02-20.csv");
    expect(buildExportFilename("ipc", "json", { history: true })).toBe(
      "vintage-ipc-history.json",
    );
  });

  it("sanitizes unsafe series ids to prevent header injection or path traversal", () => {
    expect(buildExportFilename('../ipc\r\n"evil', "csv")).toBe(
      "vintage-ipc_evil.csv",
    );
    expect(buildExportFilename("///", "json")).toBe("vintage-series.json");
  });
});

describe("formatObservationsCsv", () => {
  it("escapes quotes, commas, newlines, nulls, and preserves negative numbers", () => {
    const csv = formatObservationsCsv(sampleObservations);
    expect(csv).toBe(
      [
        "series_id,obs_date,value,published_at,source_url",
        'ipc,2024-01-01,-0.2,2024-02-05T00:00:00.000Z,"https://example.test/ipc?note=""prelim,v1""\nline2"',
        "ipc,2024-02-01,0.5,2024-03-08T00:00:00.000Z,",
      ].join("\n") + "\n",
    );
  });

  it("escapes carriage returns inside values", () => {
    const csv = formatObservationsCsv([
      {
        series_id: "ipc",
        obs_date: "2024-01-01",
        value: 1.25,
        published_at: "2024-02-05T00:00:00.000Z",
        source_url: "a\rb",
      },
    ]);
    expect(csv).toContain('"a\rb"');
  });

  it("outputs header only when observations are empty", () => {
    expect(formatObservationsCsv([])).toBe(
      "series_id,obs_date,value,published_at,source_url\n",
    );
  });
});

describe("buildExportJsonPayload and buildExportHeaders", () => {
  it("wraps observations with series and export metadata", () => {
    const params = parseExportParams(
      new URLSearchParams("as_of=2024-02-20&from=2024-01-01"),
    );
    expect(params.ok).toBe(true);
    if (!params.ok) return;

    const payload = buildExportJsonPayload(
      sampleSeries,
      sampleObservations,
      params.value,
      "2026-12-22T00:00:00.000Z",
    );

    expect(payload).toEqual({
      series: sampleSeries,
      export: {
        format: "json",
        as_of: "2024-02-20T23:59:59.999Z",
        from: "2024-01-01",
        to: null,
        history: false,
        limit: 20_000,
        offset: 0,
        row_count: 2,
        exported_at: "2026-12-22T00:00:00.000Z",
      },
      observations: sampleObservations,
    });
  });

  it("sets attachment and truncation metadata headers", () => {
    const headers = buildExportHeaders("vintage-ipc.csv", "ipc", {
      asOf: null,
      rowCount: 100,
      limit: 100,
    });
    expect(headers["content-disposition"]).toBe(
      'attachment; filename="vintage-ipc.csv"',
    );
    expect(headers["x-vintage-series"]).toBe("ipc");
    expect(headers["x-vintage-as-of"]).toBe("latest");
    expect(headers["x-vintage-row-count"]).toBe("100");
    expect(headers["x-vintage-truncated"]).toBe("true");
    expect(headers["access-control-expose-headers"]).toContain(
      "content-disposition",
    );
  });
});

describe("GET /api/v1/series/[id]/export", () => {
  beforeEach(() => {
    mockGetSeries.mockReset();
    mockGetObservations.mockReset();
    mockGetObservationHistory.mockReset();
    mockGetSeries.mockResolvedValue(sampleSeries);
    mockGetObservations.mockResolvedValue(sampleObservations);
    mockGetObservationHistory.mockResolvedValue(sampleObservations);
  });

  it("exports CSV with attachment headers and normalized as_of", async () => {
    const response = await GET(
      new Request(
        "https://vintage.example.test/api/v1/series/ipc/export?format=csv&as_of=2024-02-20",
        { headers: { "x-forwarded-for": "10.0.0.1" } },
      ),
      { params: Promise.resolve({ id: "ipc" }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="vintage-ipc-as-of-2024-02-20.csv"',
    );
    expect(response.headers.get("x-vintage-as-of")).toBe(
      "2024-02-20T23:59:59.999Z",
    );
    expect(response.headers.get("x-vintage-row-count")).toBe("2");
    expect(response.headers.get("x-vintage-truncated")).toBe("false");
    expect(mockGetObservations).toHaveBeenCalledWith(null, {
      seriesId: "ipc",
      from: null,
      to: null,
      asOf: "2024-02-20T23:59:59.999Z",
      limit: 20_000,
      offset: 0,
    });
    const text = await response.text();
    expect(text).toContain("series_id,obs_date,value,published_at,source_url");
    expect(text).toContain(
      'ipc,2024-01-01,-0.2,2024-02-05T00:00:00.000Z,"https://example.test/ipc?note=""prelim,v1""\nline2"',
    );
  });

  it("exports full history as JSON when history=true", async () => {
    const response = await GET(
      new Request(
        "https://vintage.example.test/api/v1/series/ipc/export?format=json&history=true",
        { headers: { "x-forwarded-for": "10.0.0.2" } },
      ),
      { params: Promise.resolve({ id: "ipc" }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="vintage-ipc-history.json"',
    );
    expect(mockGetObservationHistory).toHaveBeenCalledOnce();
    const json = await response.json();
    expect(json.export.history).toBe(true);
    expect(json.export.row_count).toBe(2);
    expect(json.observations).toEqual(sampleObservations);
  });

  it("returns 400 on invalid query parameters and 404 on unknown series", async () => {
    const bad = await GET(
      new Request(
        "https://vintage.example.test/api/v1/series/ipc/export?format=xml",
        { headers: { "x-forwarded-for": "10.0.0.3" } },
      ),
      { params: Promise.resolve({ id: "ipc" }) },
    );
    expect(bad.status).toBe(400);

    mockGetSeries.mockResolvedValueOnce(null);
    const missing = await GET(
      new Request(
        "https://vintage.example.test/api/v1/series/missing/export?format=csv",
        { headers: { "x-forwarded-for": "10.0.0.4" } },
      ),
      { params: Promise.resolve({ id: "missing" }) },
    );
    expect(missing.status).toBe(404);
  });
});
