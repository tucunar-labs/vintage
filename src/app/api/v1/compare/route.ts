import { normalizeAsOf } from "@/lib/dates";
import { getDb } from "@/lib/db";
import {
  badRequest,
  guard,
  json,
  notFound,
  parseLimit,
  serverError,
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
    const alignParam = (url.searchParams.get("align") ?? "union").toLowerCase();
    const normalizeParam = (
      url.searchParams.get("normalize") ?? "none"
    ).toLowerCase();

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

    return json({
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
    });
  } catch (error) {
    return serverError(error instanceof Error ? error.message : String(error));
  }
}

export { optionsResponse as OPTIONS } from "@/lib/http";
