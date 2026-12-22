import { normalizeAsOf } from "./dates";
import { MAX_LIMIT, parseLimit, parseOffset, toCsv } from "./http";
import type { ObservationRecord, SeriesSummary } from "./types";

export const EXPORT_CSV_COLUMNS = [
  "series_id",
  "obs_date",
  "value",
  "published_at",
  "source_url",
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ExportFormat = "json" | "csv";

export interface ExportQueryParams {
  format: ExportFormat;
  asOfRaw: string | null;
  asOf: string | null;
  from: string | null;
  to: string | null;
  history: boolean;
  limit: number;
  offset: number;
}

export interface ExportJsonPayload {
  series: SeriesSummary;
  export: {
    format: "json";
    as_of: string | null;
    from: string | null;
    to: string | null;
    history: boolean;
    limit: number;
    offset: number;
    row_count: number;
    exported_at: string;
  };
  observations: ObservationRecord[];
}

export function isValidIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function parseExportParams(
  searchParams: URLSearchParams,
): { ok: true; value: ExportQueryParams } | { ok: false; error: string } {
  const rawFormat = (searchParams.get("format") ?? "json").toLowerCase();
  if (rawFormat !== "json" && rawFormat !== "csv") {
    return { ok: false, error: "format must be 'json' or 'csv'" };
  }

  const rawHistory = searchParams.get("history");
  if (
    rawHistory !== null &&
    rawHistory !== "" &&
    rawHistory !== "true" &&
    rawHistory !== "false"
  ) {
    return { ok: false, error: "history must be 'true' or 'false'" };
  }
  const history = rawHistory === "true";

  const asOfRaw = searchParams.get("as_of")?.trim() || null;
  let asOf: string | null = null;
  if (asOfRaw) {
    if (history) {
      return {
        ok: false,
        error: "as_of cannot be combined with history=true",
      };
    }
    if (DATE_RE.test(asOfRaw) && !isValidIsoDate(asOfRaw)) {
      return { ok: false, error: `Invalid as_of date: ${asOfRaw}` };
    }
    try {
      asOf = normalizeAsOf(asOfRaw);
    } catch {
      return {
        ok: false,
        error: `as_of must be a valid ISO date or timestamp: ${asOfRaw}`,
      };
    }
  }

  const from = searchParams.get("from")?.trim() || null;
  const to = searchParams.get("to")?.trim() || null;
  for (const [name, value] of [
    ["from", from],
    ["to", to],
  ] as const) {
    if (value && !isValidIsoDate(value)) {
      return {
        ok: false,
        error: `${name} must be a valid date formatted as YYYY-MM-DD`,
      };
    }
  }
  if (from && to && from > to) {
    return { ok: false, error: "from must be on or before to" };
  }

  const limit = parseLimit(searchParams.get("limit"), MAX_LIMIT, MAX_LIMIT);
  if (!limit.ok) return { ok: false, error: limit.error };

  const offset = parseOffset(searchParams.get("offset"));
  if (!offset.ok) return { ok: false, error: offset.error };

  return {
    ok: true,
    value: {
      format: rawFormat,
      asOfRaw,
      asOf,
      from,
      to,
      history,
      limit: limit.value,
      offset: offset.value,
    },
  };
}

function sanitizeSegment(value: string, fallback: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

export function buildExportFilename(
  seriesId: string,
  format: ExportFormat,
  options: { asOf?: string | null; history?: boolean } = {},
): string {
  const safeId = sanitizeSegment(seriesId, "series");
  let suffix = "";
  if (options.history) {
    suffix = "-history";
  } else if (options.asOf) {
    const datePart = options.asOf.slice(0, 10);
    suffix = `-as-of-${sanitizeSegment(datePart, "snapshot")}`;
  }
  return `vintage-${safeId}${suffix}.${format}`;
}

export function formatObservationsCsv(
  observations: ReadonlyArray<ObservationRecord>,
): string {
  return `${toCsv(observations, EXPORT_CSV_COLUMNS)}\n`;
}

export function buildExportJsonPayload(
  series: SeriesSummary,
  observations: ObservationRecord[],
  params: ExportQueryParams,
  exportedAt: string = new Date().toISOString(),
): ExportJsonPayload {
  return {
    series,
    export: {
      format: "json",
      as_of: params.asOf,
      from: params.from,
      to: params.to,
      history: params.history,
      limit: params.limit,
      offset: params.offset,
      row_count: observations.length,
      exported_at: exportedAt,
    },
    observations,
  };
}

export function buildExportHeaders(
  filename: string,
  seriesId: string,
  meta: { asOf: string | null; rowCount: number; limit: number },
): Record<string, string> {
  return {
    "content-disposition": `attachment; filename="${filename}"`,
    "x-vintage-series": sanitizeSegment(seriesId, "series"),
    "x-vintage-as-of": meta.asOf ?? "latest",
    "x-vintage-row-count": String(meta.rowCount),
    "x-vintage-truncated": String(meta.rowCount >= meta.limit),
    "access-control-expose-headers":
      "content-disposition, x-vintage-series, x-vintage-as-of, x-vintage-row-count, x-vintage-truncated",
  };
}
