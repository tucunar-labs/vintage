import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import {
  filterSeries,
  hasSeriesFilters,
  parseSeriesFilters,
  VALID_FREQUENCIES,
} from "@/lib/catalog";
import { compareObservations } from "@/lib/compare";
import { normalizeAsOf } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { guard, MAX_LIMIT, optionsResponse } from "@/lib/http";
import {
  alignSeriesObservations,
  MAX_COMPARE_SERIES,
  MIN_COMPARE_SERIES,
} from "@/lib/multi-series";
import {
  getObservationHistory,
  getObservations,
  getSeries,
  getVintages,
  listSeries,
  searchSeries,
} from "@/lib/queries";
import { buildRevisionMatrix } from "@/lib/revisions";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function text(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      "list_series",
      {
        title: "List series",
        description:
          "List macroeconomic series archived in vintage, with coverage and vintage counts. Optionally filter by source, frequency, or free-text query q (case-insensitive substring match on id, name, description, or source).",
        inputSchema: z.object({
          source: z
            .string()
            .optional()
            .describe(
              "Filter by source or institution (case-insensitive substring, e.g. 'bcch', 'ine')",
            ),
          frequency: z
            .enum(VALID_FREQUENCIES)
            .optional()
            .describe("Filter by observation frequency"),
          q: z
            .string()
            .optional()
            .describe(
              "Case-insensitive substring search matching id, name, description, or source",
            ),
        }),
      },
      async ({ source, frequency, q }) => {
        const parsed = parseSeriesFilters({ source, frequency, q });
        if (!parsed.ok) {
          return {
            content: [{ type: "text" as const, text: parsed.error }],
            isError: true,
          };
        }
        try {
          const sql = getDb();
          const filters = parsed.value;
          const hasFilters = hasSeriesFilters(filters);
          const rawSeries = hasFilters
            ? await listSeries(sql, filters)
            : await listSeries(sql);
          const series = hasFilters ? filterSeries(rawSeries, filters) : rawSeries;
          return text({ count: series.length, series });
        } catch (error) {
          return {
            content: [
              {
                type: "text" as const,
                text: error instanceof Error ? error.message : String(error),
              },
            ],
            isError: true,
          };
        }
      },
    );

    server.registerTool(
      "search_series",
      {
        title: "Search series",
        description:
          "Search series by id, name, description or source (case-insensitive), optionally filtered by source or frequency.",
        inputSchema: z.object({
          query: z.string().min(1).describe("Free-text search term, e.g. 'ipc'"),
          source: z
            .string()
            .optional()
            .describe(
              "Filter by source or institution (case-insensitive substring, e.g. 'bcch', 'ine')",
            ),
          frequency: z
            .enum(VALID_FREQUENCIES)
            .optional()
            .describe("Filter by observation frequency"),
          limit: z
            .number()
            .int()
            .min(1)
            .max(50)
            .optional()
            .describe("Maximum number of matches (default 10)"),
        }),
      },
      async ({ query, source, frequency, limit }) => {
        const parsed = parseSeriesFilters({ source, frequency, q: query });
        if (!parsed.ok) {
          return {
            content: [{ type: "text" as const, text: parsed.error }],
            isError: true,
          };
        }
        try {
          const sql = getDb();
          const filters = parsed.value;
          const rawMatches = await searchSeries(sql, filters.q ?? query, {
            source: filters.source,
            frequency: filters.frequency,
          });
          const matches = filterSeries(rawMatches, filters);
          const max = limit ?? 10;
          return text({
            count: Math.min(matches.length, max),
            series: matches.slice(0, max),
          });
        } catch (error) {
          return {
            content: [
              {
                type: "text" as const,
                text: error instanceof Error ? error.message : String(error),
              },
            ],
            isError: true,
          };
        }
      },
    );

    server.registerTool(
      "get_series",
      {
        title: "Get series",
        description: "Metadata, coverage and vintage count for a single series.",
        inputSchema: z.object({
          series_id: z.string().describe("Series id, e.g. 'ipc'"),
        }),
      },
      async ({ series_id }) => {
        const series = await getSeries(getDb(), series_id);
        if (!series) {
          return {
            content: [{ type: "text" as const, text: `Unknown series: ${series_id}` }],
            isError: true,
          };
        }
        return text(series);
      },
    );

    server.registerTool(
      "get_observations",
      {
        title: "Get observations",
        description:
          "Point-in-time observations for a series. With as_of, each reference period returns the value known on that date (the row with the greatest published_at <= as_of), i.e. the vintage as published.",
        inputSchema: z.object({
          series_id: z.string().describe("Series id, e.g. 'ipc'"),
          as_of: z
            .string()
            .optional()
            .describe("ISO date or timestamp; only data published on or before it is used"),
          from: z.string().optional().describe("YYYY-MM-DD lower bound on the reference period"),
          to: z.string().optional().describe("YYYY-MM-DD upper bound on the reference period"),
          limit: z
            .number()
            .int()
            .min(1)
            .max(5000)
            .optional()
            .describe("Maximum number of observations to return (default 500)"),
        }),
      },
      async ({ series_id, as_of, from, to, limit }) => {
        const sql = getDb();
        const series = await getSeries(sql, series_id);
        if (!series) {
          return {
            content: [{ type: "text" as const, text: `Unknown series: ${series_id}` }],
            isError: true,
          };
        }
        const max = limit ?? 500;
        let observations;
        try {
          observations = await getObservations(sql, {
            seriesId: series_id,
            asOf: as_of ?? null,
            from: from ?? null,
            to: to ?? null,
            limit: max,
          });
        } catch (error) {
          return {
            content: [
              {
                type: "text" as const,
                text: error instanceof Error ? error.message : String(error),
              },
            ],
            isError: true,
          };
        }
        return text({
          series_id,
          as_of: as_of ?? null,
          count: observations.length,
          observations,
        });
      },
    );

    server.registerTool(
      "get_vintages",
      {
        title: "Get vintages",
        description:
          "List every publication timestamp (vintage) archived for a series along with the observation count published on each date.",
        inputSchema: z.object({
          series_id: z.string().describe("Series id, e.g. 'ipc'"),
        }),
      },
      async ({ series_id }) => {
        const sql = getDb();
        const series = await getSeries(sql, series_id);
        if (!series) {
          return {
            content: [{ type: "text" as const, text: `Unknown series: ${series_id}` }],
            isError: true,
          };
        }
        const vintages = await getVintages(sql, series_id);
        return text({
          series_id,
          count: vintages.length,
          vintages,
        });
      },
    );

    server.registerTool(
      "compare_vintages",
      {
        title: "Compare vintages",
        description:
          "Compare a series as it was known on as_of against a later snapshot (compare_to, or the latest revision when omitted). Reports revised periods, deltas, percent changes, and periods not yet published as of as_of.",
        inputSchema: z.object({
          series_id: z.string().describe("Series id, e.g. 'ipc'"),
          as_of: z
            .string()
            .describe("Earlier ISO date or timestamp to inspect"),
          compare_to: z
            .string()
            .optional()
            .describe("Reference ISO date or timestamp (defaults to latest revision)"),
          from: z.string().optional().describe("YYYY-MM-DD lower bound on the reference period"),
          to: z.string().optional().describe("YYYY-MM-DD upper bound on the reference period"),
          limit: z
            .number()
            .int()
            .min(1)
            .max(5000)
            .optional()
            .describe("Maximum number of observations per snapshot (default 500)"),
        }),
      },
      async ({ series_id, as_of, compare_to, from, to, limit }) => {
        const sql = getDb();
        const series = await getSeries(sql, series_id);
        if (!series) {
          return {
            content: [{ type: "text" as const, text: `Unknown series: ${series_id}` }],
            isError: true,
          };
        }
        const max = limit ?? 500;
        try {
          const [asOfRows, compareRows] = await Promise.all([
            getObservations(sql, {
              seriesId: series_id,
              asOf: as_of,
              from: from ?? null,
              to: to ?? null,
              limit: max,
            }),
            getObservations(sql, {
              seriesId: series_id,
              asOf: compare_to ?? null,
              from: from ?? null,
              to: to ?? null,
              limit: max,
            }),
          ]);
          const comparison = compareObservations(asOfRows, compareRows, {
            asOf: as_of,
            compareTo: compare_to ?? null,
          });
          return text({
            series_id,
            unit: series.unit,
            ...comparison,
          });
        } catch (error) {
          return {
            content: [
              {
                type: "text" as const,
                text: error instanceof Error ? error.message : String(error),
              },
            ],
            isError: true,
          };
        }
      },
    );

    server.registerTool(
      "get_revisions",
      {
        title: "Get revisions",
        description:
          "Compute the point-in-time revision triangle (release matrix) for a series across archived vintages. Returns chronological vintage timestamps, per-period first/latest releases, total and percent revisions, revision counts, per-vintage deltas, and summary statistics.",
        inputSchema: z.object({
          series_id: z.string().describe("Series id, e.g. 'ipc'"),
          from: z
            .string()
            .regex(DATE_RE, "from must be formatted as YYYY-MM-DD")
            .optional()
            .describe("YYYY-MM-DD lower bound on the reference period"),
          to: z
            .string()
            .regex(DATE_RE, "to must be formatted as YYYY-MM-DD")
            .optional()
            .describe("YYYY-MM-DD upper bound on the reference period"),
          limit: z
            .number()
            .int()
            .min(1)
            .max(20_000)
            .optional()
            .describe("Maximum number of history rows to scan (default 5000)"),
          offset: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe("Row offset into the history query (default 0)"),
        }),
      },
      async ({ series_id, from, to, limit, offset }) => {
        const sql = getDb();
        const series = await getSeries(sql, series_id);
        if (!series) {
          return {
            content: [{ type: "text" as const, text: `Unknown series: ${series_id}` }],
            isError: true,
          };
        }
        const max = limit ?? 5_000;
        const start = offset ?? 0;
        try {
          const history = await getObservationHistory(sql, {
            seriesId: series_id,
            from: from ?? null,
            to: to ?? null,
            limit: max,
            offset: start,
          });
          const matrix = buildRevisionMatrix(history);
          return text({
            series_id,
            unit: series.unit,
            from: from ?? null,
            to: to ?? null,
            limit: max,
            offset: start,
            history_count: history.length,
            ...matrix,
          });
        } catch (error) {
          return {
            content: [
              {
                type: "text" as const,
                text: error instanceof Error ? error.message : String(error),
              },
            ],
            isError: true,
          };
        }
      },
    );

    server.registerTool(
      "compare_series",
      {
        title: "Compare series",
        description:
          "Align and compare 2-5 macroeconomic series point-in-time on the union or intersection of obs_date values, optionally normalized to index=100 at each series' first non-null aligned point.",
        inputSchema: z.object({
          series: z
            .array(z.string().trim().min(1))
            .min(
              MIN_COMPARE_SERIES,
              `series must specify between ${MIN_COMPARE_SERIES} and ${MAX_COMPARE_SERIES} ids`,
            )
            .max(
              MAX_COMPARE_SERIES,
              `series must specify between ${MIN_COMPARE_SERIES} and ${MAX_COMPARE_SERIES} ids`,
            )
            .superRefine((ids, ctx) => {
              const seen = new Set<string>();
              for (const id of ids) {
                if (seen.has(id)) {
                  ctx.addIssue({
                    code: "custom",
                    message: `Duplicate series id: ${id}`,
                  });
                  return;
                }
                seen.add(id);
              }
            })
            .describe(
              `2-5 unique series ids to align and compare, e.g. ['ipc', 'imacec']`,
            ),
          as_of: z
            .string()
            .optional()
            .describe(
              "ISO date (YYYY-MM-DD) or timestamp; only data published on or before it is used",
            ),
          from: z
            .string()
            .regex(DATE_RE, "from must be formatted as YYYY-MM-DD")
            .optional()
            .describe("YYYY-MM-DD lower bound on the reference period"),
          to: z
            .string()
            .regex(DATE_RE, "to must be formatted as YYYY-MM-DD")
            .optional()
            .describe("YYYY-MM-DD upper bound on the reference period"),
          align: z
            .enum(["union", "intersection"])
            .optional()
            .describe(
              "Date alignment mode: 'union' (default) or 'intersection'",
            ),
          normalize: z
            .enum(["none", "index100"])
            .optional()
            .describe(
              "Normalization mode: 'none' (default) or 'index100' (rebased to 100 at first non-null aligned point)",
            ),
          limit: z
            .number()
            .int()
            .min(1)
            .max(MAX_LIMIT)
            .optional()
            .describe("Maximum observations fetched per series (default 1000)"),
        }),
      },
      async ({ series: ids, as_of, from, to, align, normalize, limit }) => {
        if (as_of) {
          try {
            normalizeAsOf(as_of);
          } catch (error) {
            return {
              content: [
                {
                  type: "text" as const,
                  text:
                    error instanceof Error
                      ? error.message
                      : `Invalid as_of value: ${as_of}`,
                },
              ],
              isError: true,
            };
          }
        }

        const sql = getDb();
        const mode = align ?? "union";
        const norm = normalize ?? "none";
        const max = limit ?? 1_000;

        try {
          const seriesResults = await Promise.all(
            ids.map((id) => getSeries(sql, id)),
          );
          const missingIndex = seriesResults.findIndex((item) => item === null);
          if (missingIndex !== -1) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: `Unknown series: ${ids[missingIndex]}`,
                },
              ],
              isError: true,
            };
          }
          const seriesList = seriesResults.map((item) => item!);

          const observationLists = await Promise.all(
            ids.map((id) =>
              getObservations(sql, {
                seriesId: id,
                from: from ?? null,
                to: to ?? null,
                asOf: as_of ?? null,
                limit: max,
                offset: 0,
              }),
            ),
          );

          const aligned = alignSeriesObservations(
            ids.map((id, idx) => ({
              id,
              observations: observationLists[idx],
            })),
            { mode, normalize: norm },
          );

          return text({
            series: seriesList,
            as_of: as_of ?? null,
            from: from ?? null,
            to: to ?? null,
            align: aligned.mode,
            normalize: aligned.normalize,
            limit: max,
            base: aligned.base,
            count: aligned.rows.length,
            summary: aligned.summary,
            rows: aligned.rows,
          });
        } catch (error) {
          return {
            content: [
              {
                type: "text" as const,
                text: error instanceof Error ? error.message : String(error),
              },
            ],
            isError: true,
          };
        }
      },
    );
  },
  {
    serverInfo: { name: "vintage", version: "0.1.0" },
    instructions:
      "Point-in-time (vintage) macroeconomic data for Chile, from the Banco Central de Chile and INE. Use get_observations with as_of to retrieve a series exactly as it was known on a given date, get_vintages to inspect archived publication dates, compare_vintages to measure revisions between two dates, get_revisions to inspect the full revision triangle matrix across vintages, and compare_series to align and compare 2-5 series point-in-time.",
  },
);

async function guarded(request: Request): Promise<Response> {
  try {
    const limited = await guard(request, getDb(), "mcp");
    if (limited) return limited;
  } catch {
    // If the database is unreachable, still serve the MCP handshake.
  }
  return handler(request);
}

export { guarded as GET, guarded as POST, guarded as DELETE };
export { optionsResponse as OPTIONS } from "@/lib/http";
