import { normalizeAsOf } from "@/lib/dates";
import { getDb } from "@/lib/db";
import {
  badRequest,
  CORS_HEADERS,
  guard,
  json,
  notFound,
  parseLimit,
  serverError,
  toCsv,
} from "@/lib/http";
import {
  type AlignMode,
  alignSeriesObservations,
  type NormalizeMode,
  parseCompareSeries,
} from "@/lib/multi-series";
import { getObservations, getSeries } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeFilenamePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
}

function buildCompareFilename(
  ids: ReadonlyArray<string>,
  format: "csv" | "json",
  asOf: string | null,
): string {
  const joined = ids.map(sanitizeFilenamePart).filter(Boolean).join("-");
  const suffix = asOf ? `-as-of-${sanitizeFilenamePart(asOf.slice(0, 10))}` : "";
  return `vintage-compare-${joined || "series"}${suffix}.${format}`;
}

export async function GET(request: Request) {
  try {
    const sql = getDb();
    const limited = await guard(request, sql, "compare");
    if (limited) return limited;

    const url = new URL(request.url);
    const parsedSeries = parseCompareSeries(url.searchParams.get("series"));
    if (!parsedSeries.ok) return badRequest(parsedSeries.error);
    const ids = parsedSeries.value;

    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const asOf = url.searchParams.get("as_of");
    const rawFormat = url.searchParams.get("format");
    const format = (rawFormat ?? "json").toLowerCase();
    const alignParam = (url.searchParams.get("align") ?? "union").toLowerCase();
    const normalizeParam = (
      url.searchParams.get("normalize") ?? "none"
    ).toLowerCase();

    if (format !== "json" && format !== "csv") {
      return badRequest("format must be 'json' or 'csv'");
    }

    for (const [name, value] of [
      ["from", from],
      ["to", to],
    ] as const) {
      if (value && !DATE_RE.test(value)) {
        return badRequest(`${name} must be formatted as YYYY-MM-DD`);
      }
    }

    if (asOf) {
      try {
        normalizeAsOf(asOf);
      } catch (error) {
        return badRequest(
          error instanceof Error ? error.message : `Invalid as_of value: ${asOf}`,
        );
      }
    }

    if (alignParam !== "union" && alignParam !== "intersection") {
      return badRequest("align must be 'union' or 'intersection'");
    }
    const mode: AlignMode = alignParam;

    if (normalizeParam !== "none" && normalizeParam !== "index100") {
      return badRequest("normalize must be 'none' or 'index100'");
    }
    const normalize: NormalizeMode = normalizeParam;

    const limit = parseLimit(url.searchParams.get("limit"), 1_000);
    if (!limit.ok) return badRequest(limit.error);

    const seriesResults = await Promise.all(ids.map((id) => getSeries(sql, id)));
    const missingIndex = seriesResults.findIndex((item) => item === null);
    if (missingIndex !== -1) {
      return notFound(`Unknown series: ${ids[missingIndex]}`);
    }
    const seriesList = seriesResults.map((item) => item!);

    const observationLists = await Promise.all(
      ids.map((id) =>
        getObservations(sql, {
          seriesId: id,
          from,
          to,
          asOf,
          limit: limit.value,
          offset: 0,
        }),
      ),
    );

    const aligned = alignSeriesObservations(
      ids.map((id, idx) => ({
        id,
        observations: observationLists[idx],
      })),
      { mode, normalize },
    );

    if (format === "csv") {
      const columns = ["obs_date", ...aligned.series_ids];
      const flatRows = aligned.rows.map((row) => ({
        obs_date: row.obs_date,
        ...row.values,
      }));
      const filename = buildCompareFilename(aligned.series_ids, "csv", asOf);
      return new Response(`${toCsv(flatRows, columns)}\n`, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "cache-control": "no-store",
          "content-disposition": `attachment; filename="${filename}"`,
          "access-control-expose-headers": "content-disposition",
          ...CORS_HEADERS,
        },
      });
    }

    const payload = {
      series: seriesList,
      as_of: asOf ?? null,
      from: from ?? null,
      to: to ?? null,
      align: aligned.mode,
      normalize: aligned.normalize,
      limit: limit.value,
      base: aligned.base,
      count: aligned.rows.length,
      summary: aligned.summary,
      rows: aligned.rows,
    };

    if (rawFormat !== null) {
      const filename = buildCompareFilename(aligned.series_ids, "json", asOf);
      return json(payload, {
        headers: {
          "content-disposition": `attachment; filename="${filename}"`,
          "access-control-expose-headers": "content-disposition",
        },
      });
    }

    return json(payload);
  } catch (error) {
    return serverError(error instanceof Error ? error.message : String(error));
  }
}

export { optionsResponse as OPTIONS } from "@/lib/http";
