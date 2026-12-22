import { getDb } from "@/lib/db";
import {
  badRequest,
  guard,
  json,
  notFound,
  parseLimit,
  parseOffset,
  serverError,
} from "@/lib/http";
import { getObservationHistory, getSeries } from "@/lib/queries";
import { buildRevisionMatrix } from "@/lib/revisions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const sql = getDb();
    const limited = await guard(request, sql, "revisions");
    if (limited) return limited;

    const { id } = await context.params;
    const url = new URL(request.url);
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");

    for (const [name, value] of [
      ["from", from],
      ["to", to],
    ] as const) {
      if (value && !DATE_RE.test(value)) {
        return badRequest(`${name} must be formatted as YYYY-MM-DD`);
      }
    }

    const limit = parseLimit(url.searchParams.get("limit"), 5_000);
    if (!limit.ok) return badRequest(limit.error);
    const offset = parseOffset(url.searchParams.get("offset"));
    if (!offset.ok) return badRequest(offset.error);

    const series = await getSeries(sql, id);
    if (!series) return notFound(`Unknown series: ${id}`);

    const history = await getObservationHistory(sql, {
      seriesId: id,
      from,
      to,
      limit: limit.value,
      offset: offset.value,
    });

    const matrix = buildRevisionMatrix(history);

    return json({
      series,
      from: from ?? null,
      to: to ?? null,
      limit: limit.value,
      offset: offset.value,
      history_count: history.length,
      ...matrix,
    });
  } catch (error) {
    return serverError(error instanceof Error ? error.message : String(error));
  }
}

export { optionsResponse as OPTIONS } from "@/lib/http";
