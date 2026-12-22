import {
  filterSeries,
  hasSeriesFilters,
  parseSeriesFilters,
} from "@/lib/catalog";
import { getDb } from "@/lib/db";
import { badRequest, guard, json, serverError } from "@/lib/http";
import { listSeries } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const sql = getDb();
    const limited = await guard(request, sql, "series");
    if (limited) return limited;

    const params = new URL(request.url).searchParams;
    const parsed = parseSeriesFilters({
      source: params.get("source"),
      frequency: params.get("frequency"),
      q: params.get("q"),
    });
    if (!parsed.ok) return badRequest(parsed.error);

    const filters = parsed.value;
    const hasFilters = hasSeriesFilters(filters);
    const rawSeries = hasFilters
      ? await listSeries(sql, filters)
      : await listSeries(sql);
    const series = hasFilters ? filterSeries(rawSeries, filters) : rawSeries;
    return json({ count: series.length, series });
  } catch (error) {
    return serverError(error instanceof Error ? error.message : String(error));
  }
}

export { optionsResponse as OPTIONS } from "@/lib/http";
