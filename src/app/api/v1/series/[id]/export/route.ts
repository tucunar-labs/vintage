import { getDb } from "@/lib/db";
import {
  buildExportFilename,
  buildExportHeaders,
  buildExportJsonPayload,
  formatObservationsCsv,
  parseExportParams,
} from "@/lib/export";
import {
  badRequest,
  CORS_HEADERS,
  guard,
  json,
  notFound,
  serverError,
} from "@/lib/http";
import {
  getObservationHistory,
  getObservations,
  getSeries,
} from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const sql = getDb();
    const limited = await guard(request, sql, "export");
    if (limited) return limited;

    const { id } = await context.params;
    const parsed = parseExportParams(new URL(request.url).searchParams);
    if (!parsed.ok) return badRequest(parsed.error);

    const params = parsed.value;
    const series = await getSeries(sql, id);
    if (!series) return notFound(`Unknown series: ${id}`);

    const observations = params.history
      ? await getObservationHistory(sql, {
          seriesId: id,
          from: params.from,
          to: params.to,
          limit: params.limit,
          offset: params.offset,
        })
      : await getObservations(sql, {
          seriesId: id,
          from: params.from,
          to: params.to,
          asOf: params.asOf,
          limit: params.limit,
          offset: params.offset,
        });

    const filename = buildExportFilename(series.id, params.format, {
      asOf: params.asOf,
      history: params.history,
    });
    const exportHeaders = buildExportHeaders(filename, series.id, {
      asOf: params.asOf,
      rowCount: observations.length,
      limit: params.limit,
    });

    if (params.format === "csv") {
      return new Response(formatObservationsCsv(observations), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "cache-control": "no-store",
          ...CORS_HEADERS,
          ...exportHeaders,
        },
      });
    }

    const payload = buildExportJsonPayload(series, observations, params);
    return json(payload, { headers: exportHeaders });
  } catch (error) {
    return serverError(error instanceof Error ? error.message : String(error));
  }
}

export { optionsResponse as OPTIONS } from "@/lib/http";
