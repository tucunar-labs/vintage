import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCatalogEmptyMessage,
  collectCatalogSources,
  createEmptySeriesFilters,
  describeActiveSeriesFilters,
  escapeLikePattern,
  filterSeries,
  formatCatalogCountLabel,
  formatFrequencyLabel,
  hasSeriesFilters,
  matchesSeriesFilters,
  parseSeriesFilters,
  VALID_FREQUENCIES,
} from "@/lib/catalog";
import type { SeriesSummary } from "@/lib/types";

const mockGetDb = vi.fn();
const mockGuard = vi.fn();
const mockListSeries = vi.fn();
const mockSearchSeries = vi.fn();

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
  listSeries: (...args: unknown[]) => mockListSeries(...args),
  searchSeries: (...args: unknown[]) => mockSearchSeries(...args),
  getSeries: vi.fn(),
  getObservations: vi.fn(),
  getObservationHistory: vi.fn(),
  getVintages: vi.fn(),
}));

import { POST as mcpPost } from "@/app/api/mcp/route";
import { GET as legacySeriesGet } from "@/app/api/series/route";
import { GET as v1SeriesGet } from "@/app/api/v1/series/route";

const CATALOG: SeriesSummary[] = [
  {
    id: "pib",
    name: "PIB trimestral (volumen encadenado, referencia 2018)",
    source: "Banco Central de Chile",
    unit: "miles de millones CLP",
    frequency: "quarterly",
    metadata: {
      country: "CL",
      institution: "BCCh",
      description: "Producto Interno Bruto de Chile, serie empalmada referencia 2018.",
    },
    observations: 40,
    vintages: 4,
    first_obs: "2015-01-01",
    last_obs: "2024-10-01",
    last_published_at: "2025-03-18T00:00:00.000Z",
  },
  {
    id: "ipc",
    name: "IPC, variación mensual",
    source: "INE (vía Banco Central de Chile)",
    unit: "% variación mensual",
    frequency: "monthly",
    metadata: {
      country: "CL",
      institution: "INE",
      description: "Índice de Precios al Consumidor de Chile (base 2023=100).",
    },
    observations: 120,
    vintages: 6,
    first_obs: "2015-01-01",
    last_obs: "2024-12-01",
    last_published_at: "2025-01-08T00:00:00.000Z",
  },
  {
    id: "imacec",
    name: "IMACEC, serie original (índice 2018=100)",
    source: "Banco Central de Chile",
    unit: "índice (2018=100)",
    frequency: "monthly",
    metadata: {
      country: "CL",
      institution: "BCCh",
      description: "Indicador Mensual de Actividad Económica de Chile.",
    },
    observations: 120,
    vintages: 5,
    first_obs: "2015-01-01",
    last_obs: "2024-12-01",
    last_published_at: "2025-02-01T00:00:00.000Z",
  },
  {
    id: "usd_clp",
    name: "Tipo de cambio observado (CLP/USD)",
    source: "Banco Central de Chile",
    unit: "CLP por USD",
    frequency: "daily",
    metadata: {
      country: "CL",
      institution: "BCCh",
      description: "Dólar observado: tipo de cambio nominal pesos por dólar.",
    },
    observations: 1000,
    vintages: 2,
    first_obs: "2021-01-01",
    last_obs: "2024-12-31",
    last_published_at: "2025-01-02T00:00:00.000Z",
  },
];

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

describe("parseSeriesFilters", () => {
  it("normalizes empty and whitespace values to null", () => {
    expect(parseSeriesFilters({})).toEqual({
      ok: true,
      value: { source: null, frequency: null, q: null },
    });
    expect(parseSeriesFilters({ source: "  ", frequency: "", q: "   " })).toEqual({
      ok: true,
      value: { source: null, frequency: null, q: null },
    });
  });

  it("trims source/q and lowercases valid frequencies", () => {
    expect(
      parseSeriesFilters({
        source: "  BCCh ",
        frequency: " MONTHLY ",
        q: " actividad ",
      }),
    ).toEqual({
      ok: true,
      value: { source: "BCCh", frequency: "monthly", q: "actividad" },
    });
  });

  it("rejects invalid frequency values", () => {
    const res = parseSeriesFilters({ frequency: "biweekly" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("daily, weekly, monthly, quarterly, annual");
    }
  });
});

describe("escapeLikePattern and hasSeriesFilters", () => {
  it("escapes backslash, percent, and underscore characters", () => {
    expect(escapeLikePattern("a%b_c\\d")).toBe("a\\%b\\_c\\\\d");
  });

  it("detects when any filter is active", () => {
    expect(hasSeriesFilters({})).toBe(false);
    expect(hasSeriesFilters({ source: "  ", q: "", frequency: null })).toBe(false);
    expect(hasSeriesFilters({ source: "ine" })).toBe(true);
    expect(hasSeriesFilters({ frequency: "daily" })).toBe(true);
    expect(hasSeriesFilters({ q: "ipc" })).toBe(true);
  });
});

describe("filterSeries and matchesSeriesFilters", () => {
  it("returns a shallow copy of all series when no filters are set", () => {
    const result = filterSeries(CATALOG, {});
    expect(result).toEqual(CATALOG);
    expect(result).not.toBe(CATALOG);
  });

  it("filters by source against both source label and metadata.institution", () => {
    expect(filterSeries(CATALOG, { source: "bcch" }).map((s) => s.id)).toEqual([
      "pib",
      "imacec",
      "usd_clp",
    ]);
    expect(filterSeries(CATALOG, { source: "INE" }).map((s) => s.id)).toEqual([
      "ipc",
    ]);
    expect(
      filterSeries(CATALOG, { source: "banco central" }).map((s) => s.id),
    ).toEqual(["pib", "ipc", "imacec", "usd_clp"]);
  });

  it("filters by frequency case-insensitively", () => {
    expect(filterSeries(CATALOG, { frequency: "monthly" }).map((s) => s.id)).toEqual([
      "ipc",
      "imacec",
    ]);
    expect(filterSeries(CATALOG, { frequency: "weekly" })).toEqual([]);
  });

  it("matches q case-insensitively across id, name, description, and source", () => {
    expect(filterSeries(CATALOG, { q: "USD_CLP" }).map((s) => s.id)).toEqual([
      "usd_clp",
    ]);
    expect(filterSeries(CATALOG, { q: "VARIACIÓN" }).map((s) => s.id)).toEqual([
      "ipc",
    ]);
    expect(filterSeries(CATALOG, { q: "actividad económica" }).map((s) => s.id)).toEqual([
      "imacec",
    ]);
    expect(filterSeries(CATALOG, { q: "EMPALMADA" }).map((s) => s.id)).toEqual([
      "pib",
    ]);
    expect(filterSeries(CATALOG, { q: "vía banco central" }).map((s) => s.id)).toEqual([
      "ipc",
    ]);
    expect(
      matchesSeriesFilters(
        {
          id: "custom",
          name: "Custom",
          source: "Test",
          frequency: "annual",
          description: "Top-level description match",
          metadata: null,
        },
        { q: "TOP-LEVEL" },
      ),
    ).toBe(true);
  });

  it("combines source, frequency, and q filters and handles empty matches", () => {
    expect(
      filterSeries(CATALOG, {
        source: "bcch",
        frequency: "monthly",
        q: "actividad",
      }).map((s) => s.id),
    ).toEqual(["imacec"]);
    expect(
      filterSeries(CATALOG, {
        source: "ine",
        frequency: "quarterly",
      }),
    ).toEqual([]);
    expect(filterSeries(CATALOG, { source: "nonexistent" })).toEqual([]);
    expect(filterSeries(CATALOG, { q: "no-such-series" })).toEqual([]);
  });

  it("handles series without metadata or description cleanly", () => {
    const bare = {
      id: "bare",
      name: "Bare series",
      source: "Local",
      frequency: "annual" as const,
      metadata: {},
    };
    expect(matchesSeriesFilters(bare, { q: "bare" })).toBe(true);
    expect(matchesSeriesFilters(bare, { q: "missing" })).toBe(false);
    expect(matchesSeriesFilters(bare, { source: "bcch" })).toBe(false);
  });
});

describe("catalog filter UI helpers", () => {
  it("collects unique sorted sources and ignores missing or blank entries", () => {
    expect(collectCatalogSources([])).toEqual([]);
    expect(
      collectCatalogSources([
        { source: "INE (vía Banco Central de Chile)" },
        { source: "  " },
        { source: null },
        { source: undefined },
        { source: "Banco Central de Chile" },
        { source: "  banco central de chile " },
        { source: "BCCh" },
      ]),
    ).toEqual([
      "Banco Central de Chile",
      "BCCh",
      "INE (vía Banco Central de Chile)",
    ]);
  });

  it("formats frequency labels for every valid frequency", () => {
    const labels = VALID_FREQUENCIES.map((freq) => formatFrequencyLabel(freq));
    expect(labels).toEqual([
      "Diaria",
      "Semanal",
      "Mensual",
      "Trimestral",
      "Anual",
    ]);
  });

  it("formats visible result counts including empty and singular catalogs", () => {
    expect(formatCatalogCountLabel(0, 0)).toBe("0 de 0 series");
    expect(formatCatalogCountLabel(1, 1)).toBe("1 de 1 serie");
    expect(formatCatalogCountLabel(2, 4)).toBe("2 de 4 series");
    expect(formatCatalogCountLabel(10, 4)).toBe("4 de 4 series");
    expect(formatCatalogCountLabel(-1, -3)).toBe("0 de 0 series");
  });

  it("describes active filters and ignores whitespace-only values", () => {
    expect(describeActiveSeriesFilters(createEmptySeriesFilters())).toEqual([]);
    expect(describeActiveSeriesFilters({ q: "   ", source: "", frequency: null })).toEqual([]);
    expect(
      describeActiveSeriesFilters({
        q: " actividad ",
        frequency: "monthly",
        source: " INE ",
      }),
    ).toEqual([
      "búsqueda “actividad”",
      "frecuencia Mensual",
      "fuente “INE”",
    ]);
  });

  it("builds empty-state messages for empty catalogs, active filters, and resets", () => {
    expect(buildCatalogEmptyMessage({}, 0)).toBe(
      "No hay series disponibles en el catálogo.",
    );
    expect(
      buildCatalogEmptyMessage(
        { q: "cobre", frequency: "quarterly", source: "INE" },
        CATALOG.length,
      ),
    ).toBe(
      "No se encontraron series para búsqueda “cobre” · frecuencia Trimestral · fuente “INE”.",
    );
    expect(buildCatalogEmptyMessage({}, CATALOG.length)).toBe(
      "No se encontraron series.",
    );

    const reset = createEmptySeriesFilters();
    expect(hasSeriesFilters(reset)).toBe(false);
    expect(filterSeries(CATALOG, reset)).toHaveLength(CATALOG.length);
  });

  it("handles combined filters and missing metadata safely in UI filtering", () => {
    const withMissingMetadata = [
      ...CATALOG,
      {
        id: "sin_meta",
        name: "Serie sin metadata",
        source: "Fuente Externa",
        unit: "índice",
        frequency: "annual" as const,
        metadata: {},
        observations: 0,
        vintages: 0,
        first_obs: null,
        last_obs: null,
        last_published_at: null,
      },
    ];

    expect(
      filterSeries(withMissingMetadata, {
        source: "Fuente Externa",
        frequency: "annual",
        q: "sin metadata",
      }).map((s) => s.id),
    ).toEqual(["sin_meta"]);

    expect(
      filterSeries(withMissingMetadata, {
        source: "BCCh",
        frequency: "annual",
      }),
    ).toEqual([]);

    expect(filterSeries([], { q: "ipc", frequency: "monthly" })).toEqual([]);
  });
});

describe("GET /api/v1/series and /api/series", () => {
  const fakeSql = { tag: "fake-sql" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockReturnValue(fakeSql);
    mockGuard.mockResolvedValue(null);
    mockListSeries.mockResolvedValue(CATALOG);
  });

  it("returns the full catalog when no filters are supplied (backward compatible)", async () => {
    const response = await v1SeriesGet(new Request("https://vintage.test/api/v1/series"));
    expect(response.status).toBe(200);
    expect(mockListSeries).toHaveBeenCalledTimes(1);
    expect(mockListSeries).toHaveBeenCalledWith(fakeSql);
    const body = await response.json();
    expect(body.count).toBe(CATALOG.length);
    expect(body.series.map((s: SeriesSummary) => s.id)).toEqual(
      CATALOG.map((s) => s.id),
    );
  });

  it("treats empty/whitespace query parameters as unset", async () => {
    const response = await legacySeriesGet(
      new Request("https://vintage.test/api/series?source=%20&frequency=&q=%20%20"),
    );
    expect(response.status).toBe(200);
    expect(mockListSeries).toHaveBeenCalledWith(fakeSql);
    const body = await response.json();
    expect(body.count).toBe(CATALOG.length);
  });

  it("applies combined source, frequency, and case-insensitive q filters", async () => {
    const response = await v1SeriesGet(
      new Request(
        "https://vintage.test/api/v1/series?source=BCCh&frequency=MONTHLY&q=ACTIVIDAD",
      ),
    );
    expect(response.status).toBe(200);
    expect(mockListSeries).toHaveBeenCalledWith(fakeSql, {
      source: "BCCh",
      frequency: "monthly",
      q: "ACTIVIDAD",
    });
    const body = await response.json();
    expect(body.count).toBe(1);
    expect(body.series[0].id).toBe("imacec");
  });

  it("matches q against description and returns empty array for unknown source", async () => {
    const descRes = await v1SeriesGet(
      new Request("https://vintage.test/api/v1/series?q=precios%20al%20consumidor"),
    );
    expect(descRes.status).toBe(200);
    const descBody = await descRes.json();
    expect(descBody.count).toBe(1);
    expect(descBody.series[0].id).toBe("ipc");

    const unknownRes = await v1SeriesGet(
      new Request("https://vintage.test/api/v1/series?source=unknown_agency"),
    );
    expect(unknownRes.status).toBe(200);
    const unknownBody = await unknownRes.json();
    expect(unknownBody).toEqual({ count: 0, series: [] });
  });

  it("returns 400 for invalid frequency without querying the database", async () => {
    const response = await v1SeriesGet(
      new Request("https://vintage.test/api/v1/series?frequency=hourly"),
    );
    expect(response.status).toBe(400);
    expect(mockListSeries).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.error).toContain("frequency must be one of");
  });

  it("returns 500 when the database throws", async () => {
    mockGetDb.mockImplementation(() => {
      throw new Error("DATABASE_URL is not set");
    });
    const response = await v1SeriesGet(
      new Request("https://vintage.test/api/v1/series"),
    );
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe("DATABASE_URL is not set");
  });
});

describe("MCP list_series and search_series catalog filters", () => {
  const fakeSql = { tag: "fake-sql" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockReturnValue(fakeSql);
    mockGuard.mockResolvedValue(null);
    mockListSeries.mockResolvedValue(CATALOG);
    mockSearchSeries.mockResolvedValue(CATALOG);
  });

  it("lists all series when list_series is called with no arguments", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: { name: "list_series", arguments: {} },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).not.toBe(true);
    expect(mockListSeries).toHaveBeenCalledWith(fakeSql);
    const data = JSON.parse(payload.result.content[0].text);
    expect(data.count).toBe(CATALOG.length);
  });

  it("filters list_series by source, frequency, and case-insensitive q", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "list_series",
        arguments: { source: "bcch", frequency: "monthly", q: "ACTIVIDAD" },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).not.toBe(true);
    expect(mockListSeries).toHaveBeenCalledWith(fakeSql, {
      source: "bcch",
      frequency: "monthly",
      q: "ACTIVIDAD",
    });
    const data = JSON.parse(payload.result.content[0].text);
    expect(data.count).toBe(1);
    expect(data.series[0].id).toBe("imacec");
  });

  it("returns empty list for unknown source and isError for invalid frequency", async () => {
    const empty = await callMcp({
      method: "tools/call",
      params: {
        name: "list_series",
        arguments: { source: "fred" },
      },
    });
    expect(empty.response.status).toBe(200);
    expect(empty.payload.result.isError).not.toBe(true);
    expect(JSON.parse(empty.payload.result.content[0].text)).toEqual({
      count: 0,
      series: [],
    });

    const invalid = await callMcp({
      method: "tools/call",
      params: {
        name: "list_series",
        arguments: { frequency: "decade" },
      },
    });
    expect(invalid.response.status).toBe(200);
    expect(invalid.payload.result.isError).toBe(true);
  });

  it("filters search_series by source and frequency and respects limit", async () => {
    const { response, payload } = await callMcp({
      method: "tools/call",
      params: {
        name: "search_series",
        arguments: {
          query: "chile",
          source: "bcch",
          frequency: "monthly",
          limit: 5,
        },
      },
    });
    expect(response.status).toBe(200);
    expect(payload.result.isError).not.toBe(true);
    expect(mockSearchSeries).toHaveBeenCalledWith(fakeSql, "chile", {
      source: "bcch",
      frequency: "monthly",
    });
    const data = JSON.parse(payload.result.content[0].text);
    expect(data.count).toBe(1);
    expect(data.series[0].id).toBe("imacec");

    const invalid = await callMcp({
      method: "tools/call",
      params: {
        name: "search_series",
        arguments: { query: "ipc", frequency: "hourly" },
      },
    });
    expect(invalid.response.status).toBe(200);
    expect(invalid.payload.result.isError).toBe(true);
  });
});
