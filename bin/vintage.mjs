#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_BASE_URL = "https://vintage-gray-one.vercel.app";

export const HELP_TEXT = `vintage — point-in-time macroeconomic data CLI

Usage:
  vintage <command> [arguments] [options]

Commands:
  list                        List all archived macroeconomic series (alias: series)
  series                      List or filter archived macroeconomic series
  search <query>              Search series by id, name, description, or source
  get <series_id>             Show metadata and latest observations for a series
  obs <series_id>             Query observations (point-in-time or full history)
  vintages <series_id>        List every archived publication date for a series
  compare <series_id>         Compare revisions between --as-of and --to-as-of (or latest)
  compare-series <id> <id>..  Align and compare 2-5 series point-in-time (space or comma-separated)
  revisions <series_id>       Show the revision triangle matrix for a series
  export <series_id>          Export bulk observations (CSV or JSON)
  help                        Show this help message

Options:
  --base-url <url>            API base URL (env: VINTAGE_BASE_URL, default: ${DEFAULT_BASE_URL})
  --source <name>             Filter catalog by source or institution (list / series / search)
  --frequency <freq>          Filter catalog by frequency: daily|weekly|monthly|quarterly|annual
  --q <query>                 Filter catalog by id, name, description, or source (list / series)
  --as-of <date|timestamp>    Point-in-time cutoff for obs / compare / compare-series / export
  --to-as-of <date|timestamp> Reference cutoff for compare (default: latest revision)
  --from <YYYY-MM-DD>         Lower bound on reference period
  --to <YYYY-MM-DD>           Upper bound on reference period
  --align <union|intersection> Alignment mode for compare-series (default: union)
  --normalize <none|index100> Normalization mode for compare-series (default: none)
  --history                   Return all archived vintage rows (obs / export)
  --format <json|csv|table>   Output format (obs/export: json|csv; revisions: json|table; compare-series: json|csv|table; default: json)
  --limit <n>                 Maximum rows per request
  --offset <n>                Pagination offset
  -h, --help                  Show this help message

Examples:
  vintage list
  vintage series --source bcch --frequency monthly --q actividad
  vintage search ipc
  vintage obs imacec --as-of 2025-06-30
  vintage obs usd_clp --from 2025-01-01 --format csv
  vintage vintages ipc
  vintage compare ipc --as-of 2024-02-20
  vintage compare-series ipc imacec --as-of 2025-06-30 --normalize index100 --format table
  vintage compare-series ipc,imacec --align intersection --format csv
  vintage revisions pib --from 2024-01-01 --format table
  vintage export ipc --format csv --as-of 2024-02-20
  vintage export usd_clp --history --format json
`;

const VALUE_FLAGS = new Set([
  "--base-url",
  "--source",
  "--frequency",
  "--q",
  "--as-of",
  "--to-as-of",
  "--from",
  "--to",
  "--align",
  "--normalize",
  "--format",
  "--limit",
  "--offset",
]);

const BOOLEAN_FLAGS = new Set(["--history", "--help", "-h"]);
const VALID_FORMATS = new Set(["json", "csv", "table"]);
const VALID_FREQUENCIES = new Set([
  "daily",
  "weekly",
  "monthly",
  "quarterly",
  "annual",
]);
const VALID_ALIGN_MODES = new Set(["union", "intersection"]);
const VALID_NORMALIZE_MODES = new Set(["none", "index100"]);
const MIN_COMPARE_SERIES = 2;
const MAX_COMPARE_SERIES = 5;

function normalizeFrequency(value) {
  const normalized = value.trim().toLowerCase();
  if (!VALID_FREQUENCIES.has(normalized)) {
    throw new Error(
      `Invalid --frequency '${value}' (expected one of: ${Array.from(VALID_FREQUENCIES).join(", ")})`,
    );
  }
  return normalized;
}

/**
 * Parses CLI argv tokens into a command, positional args, and options.
 */
export function parseCliArgs(argv) {
  const positionals = [];
  const options = {
    baseUrl: process.env.VINTAGE_BASE_URL || DEFAULT_BASE_URL,
    source: null,
    frequency: null,
    q: null,
    asOf: null,
    toAsOf: null,
    from: null,
    to: null,
    align: null,
    normalize: null,
    history: false,
    format: "json",
    limit: null,
    offset: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (BOOLEAN_FLAGS.has(token)) {
      if (token === "--history") options.history = true;
      if (token === "--help" || token === "-h") options.help = true;
      continue;
    }

    const eqIndex = token.indexOf("=");
    const flag = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    if (VALUE_FLAGS.has(flag)) {
      const value = eqIndex >= 0 ? token.slice(eqIndex + 1) : argv[i + 1];
      if (value === undefined || (eqIndex < 0 && value.startsWith("-"))) {
        throw new Error(`Missing value for option ${flag}`);
      }
      if (eqIndex < 0) i += 1;

      switch (flag) {
        case "--base-url":
          options.baseUrl = value;
          break;
        case "--source":
          options.source = value;
          break;
        case "--frequency":
          options.frequency = normalizeFrequency(value);
          break;
        case "--q":
          options.q = value;
          break;
        case "--as-of":
          options.asOf = value;
          break;
        case "--to-as-of":
          options.toAsOf = value;
          break;
        case "--from":
          options.from = value;
          break;
        case "--to":
          options.to = value;
          break;
        case "--align":
          if (!VALID_ALIGN_MODES.has(value)) {
            throw new Error(
              `Invalid --align '${value}' (expected 'union' or 'intersection')`,
            );
          }
          options.align = value;
          break;
        case "--normalize":
          if (!VALID_NORMALIZE_MODES.has(value)) {
            throw new Error(
              `Invalid --normalize '${value}' (expected 'none' or 'index100')`,
            );
          }
          options.normalize = value;
          break;
        case "--format":
          if (!VALID_FORMATS.has(value)) {
            throw new Error(
              `Invalid --format '${value}' (expected 'json', 'csv', or 'table')`,
            );
          }
          options.format = value;
          break;
        case "--limit": {
          const parsed = Number(value);
          if (!Number.isInteger(parsed) || parsed < 1) {
            throw new Error(`Invalid --limit '${value}' (expected positive integer)`);
          }
          options.limit = parsed;
          break;
        }
        case "--offset": {
          const parsed = Number(value);
          if (!Number.isInteger(parsed) || parsed < 0) {
            throw new Error(`Invalid --offset '${value}' (expected non-negative integer)`);
          }
          options.offset = parsed;
          break;
        }
      }
      continue;
    }

    if (token.startsWith("-")) {
      throw new Error(`Unknown option: ${token}`);
    }

    positionals.push(token);
  }

  const command = positionals[0] ?? (options.help ? "help" : "");
  const args = positionals.slice(1);
  return { command, args, options };
}

function normalizeBaseUrl(baseUrl) {
  return baseUrl.replace(/\/+$/, "");
}

function parseCompareSeriesArgs(args) {
  const ids = args
    .flatMap((arg) => arg.split(","))
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (ids.length < MIN_COMPARE_SERIES || ids.length > MAX_COMPARE_SERIES) {
    throw new Error(
      `compare-series requires between ${MIN_COMPARE_SERIES} and ${MAX_COMPARE_SERIES} series ids`,
    );
  }

  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) {
      throw new Error(`Duplicate series id: ${id}`);
    }
    seen.add(id);
  }

  return ids;
}

function applySeriesFilters(url, options) {
  const source = options.source?.trim();
  if (source) url.searchParams.set("source", source);
  if (options.frequency !== null && options.frequency !== undefined) {
    const rawFrequency = String(options.frequency).trim();
    if (rawFrequency) {
      url.searchParams.set("frequency", normalizeFrequency(rawFrequency));
    }
  }
  const q = options.q?.trim();
  if (q) url.searchParams.set("q", q);
}

/**
 * Builds the REST API URL for a given CLI command.
 */
export function buildApiUrl(command, args, options) {
  const base = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);

  switch (command) {
    case "list":
    case "series": {
      const url = new URL(`${base}/api/series`);
      applySeriesFilters(url, options);
      return url.toString();
    }
    case "search": {
      const query = args.join(" ").trim();
      if (!query) throw new Error("search requires a <query> argument");
      const url = new URL(`${base}/api/series`);
      applySeriesFilters(url, {
        source: options.source,
        frequency: options.frequency,
      });
      url.searchParams.set("q", query);
      return url.toString();
    }
    case "get": {
      const id = args[0];
      if (!id) throw new Error("get requires a <series_id> argument");
      return `${base}/api/series/${encodeURIComponent(id)}`;
    }
    case "vintages": {
      const id = args[0];
      if (!id) throw new Error("vintages requires a <series_id> argument");
      return `${base}/api/series/${encodeURIComponent(id)}/vintages`;
    }
    case "obs": {
      const id = args[0];
      if (!id) throw new Error("obs requires a <series_id> argument");
      if (options.format && options.format !== "json" && options.format !== "csv") {
        throw new Error(
          `Invalid --format '${options.format}' for obs (expected 'json' or 'csv')`,
        );
      }
      const url = new URL(`${base}/api/series/${encodeURIComponent(id)}/observations`);
      if (options.asOf) url.searchParams.set("as_of", options.asOf);
      if (options.from) url.searchParams.set("from", options.from);
      if (options.to) url.searchParams.set("to", options.to);
      if (options.history) url.searchParams.set("history", "true");
      if (options.format && options.format !== "json") {
        url.searchParams.set("format", options.format);
      }
      if (options.limit !== null && options.limit !== undefined) {
        url.searchParams.set("limit", String(options.limit));
      }
      if (options.offset !== null && options.offset !== undefined) {
        url.searchParams.set("offset", String(options.offset));
      }
      return url.toString();
    }
    case "revisions": {
      const id = args[0];
      if (!id) throw new Error("revisions requires a <series_id> argument");
      if (options.format && options.format !== "json" && options.format !== "table") {
        throw new Error(
          `Invalid --format '${options.format}' for revisions (expected 'table' or 'json')`,
        );
      }
      const url = new URL(`${base}/api/v1/series/${encodeURIComponent(id)}/revisions`);
      if (options.from) url.searchParams.set("from", options.from);
      if (options.to) url.searchParams.set("to", options.to);
      if (options.limit !== null && options.limit !== undefined) {
        url.searchParams.set("limit", String(options.limit));
      }
      if (options.offset !== null && options.offset !== undefined) {
        url.searchParams.set("offset", String(options.offset));
      }
      return url.toString();
    }
    case "export": {
      const id = args[0];
      if (!id) throw new Error("export requires a <series_id> argument");
      if (options.format && options.format !== "json" && options.format !== "csv") {
        throw new Error(
          `Invalid --format '${options.format}' for export (expected 'csv' or 'json')`,
        );
      }
      const url = new URL(`${base}/api/v1/series/${encodeURIComponent(id)}/export`);
      if (options.format && options.format !== "json") {
        url.searchParams.set("format", options.format);
      }
      if (options.asOf) url.searchParams.set("as_of", options.asOf);
      if (options.from) url.searchParams.set("from", options.from);
      if (options.to) url.searchParams.set("to", options.to);
      if (options.history) url.searchParams.set("history", "true");
      if (options.limit !== null && options.limit !== undefined) {
        url.searchParams.set("limit", String(options.limit));
      }
      if (options.offset !== null && options.offset !== undefined) {
        url.searchParams.set("offset", String(options.offset));
      }
      return url.toString();
    }
    case "compare-series": {
      const ids = parseCompareSeriesArgs(args);
      if (options.format && !VALID_FORMATS.has(options.format)) {
        throw new Error(
          `Invalid --format '${options.format}' for compare-series (expected 'json', 'csv', or 'table')`,
        );
      }
      const url = new URL(`${base}/api/v1/compare`);
      url.searchParams.set("series", ids.join(","));
      if (options.asOf) url.searchParams.set("as_of", options.asOf);
      if (options.from) url.searchParams.set("from", options.from);
      if (options.to) url.searchParams.set("to", options.to);
      if (options.align) {
        if (!VALID_ALIGN_MODES.has(options.align)) {
          throw new Error(
            `Invalid --align '${options.align}' (expected 'union' or 'intersection')`,
          );
        }
        url.searchParams.set("align", options.align);
      }
      if (options.normalize) {
        if (!VALID_NORMALIZE_MODES.has(options.normalize)) {
          throw new Error(
            `Invalid --normalize '${options.normalize}' (expected 'none' or 'index100')`,
          );
        }
        url.searchParams.set("normalize", options.normalize);
      }
      if (options.limit !== null && options.limit !== undefined) {
        url.searchParams.set("limit", String(options.limit));
      }
      return url.toString();
    }
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

function round(value, decimals = 6) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Computes a revision diff between two observation arrays from the API.
 * @param {Array<{ obs_date: string; value: number; published_at: string }>} asOfRows
 * @param {Array<{ obs_date: string; value: number; published_at: string }>} compareRows
 * @param {{ asOf?: string | null; compareTo?: string | null; epsilon?: number }} [opts]
 */
export function diffObservations(
  asOfRows,
  compareRows,
  { asOf = null, compareTo = null, epsilon = 1e-9 } = {},
) {
  const asOfMap = new Map();
  for (const row of asOfRows) {
    asOfMap.set(row.obs_date, row);
  }

  const compareDates = new Set();
  const revisions = [];
  let overlapping = 0;
  let unpublished = 0;

  for (const latest of compareRows) {
    compareDates.add(latest.obs_date);
    const known = asOfMap.get(latest.obs_date);
    if (!known) {
      unpublished += 1;
      continue;
    }
    overlapping += 1;
    const delta = latest.value - known.value;
    if (Math.abs(delta) > epsilon) {
      revisions.push({
        obs_date: latest.obs_date,
        as_of_value: known.value,
        as_of_published_at: known.published_at,
        compare_value: latest.value,
        compare_published_at: latest.published_at,
        delta: round(delta, 6),
        pct_change:
          Math.abs(known.value) > epsilon
            ? round((delta / Math.abs(known.value)) * 100, 4)
            : null,
      });
    }
  }

  revisions.sort((a, b) =>
    a.obs_date > b.obs_date ? -1 : a.obs_date < b.obs_date ? 1 : 0,
  );

  let maxAbsDelta = null;
  let sumAbsDelta = 0;
  if (revisions.length > 0) {
    maxAbsDelta = 0;
    for (const rev of revisions) {
      const absDelta = Math.abs(rev.delta);
      sumAbsDelta += absDelta;
      if (absDelta > maxAbsDelta) maxAbsDelta = absDelta;
    }
    maxAbsDelta = round(maxAbsDelta, 6);
  }

  return {
    as_of: asOf,
    compare_to: compareTo,
    total_periods: compareDates.size,
    overlapping_periods: overlapping,
    unpublished_count: unpublished,
    revised_count: revisions.length,
    max_abs_delta: maxAbsDelta,
    mean_abs_delta:
      revisions.length > 0 ? round(sumAbsDelta / revisions.length, 6) : null,
    revisions,
  };
}

function formatNumber(value, decimals = 6) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  const rounded = round(Number(value), decimals);
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function formatSignedNumber(value, decimals = 6) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  const rounded = round(Number(value), decimals);
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return normalized > 0 ? `+${normalized}` : String(normalized);
}

function formatPct(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  const rounded = round(Number(value), 2);
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const prefix = normalized > 0 ? "+" : "";
  return `${prefix}${normalized.toFixed(2)}%`;
}

function formatDateOnly(iso) {
  if (!iso || typeof iso !== "string") return "—";
  return iso.slice(0, 10);
}

/**
 * Formats a revision matrix API response as an aligned plain-text table.
 * @param {{
 *   series?: { id?: string; unit?: string | null };
 *   periods?: Array<{
 *     obs_date: string;
 *     first_release?: { published_at?: string; value?: number };
 *     latest_release?: { published_at?: string; value?: number };
 *     total_delta?: number;
 *     pct_revision?: number | null;
 *     revision_count?: number;
 *     revised?: boolean;
 *   }>;
 *   summary?: {
 *     period_count?: number;
 *     revised_period_count?: number;
 *     vintage_count?: number;
 *     total_revisions?: number;
 *   };
 * }} payload
 */
export function formatRevisionTable(payload) {
  const lines = [];
  const seriesId = payload?.series?.id;
  const unit = payload?.series?.unit;
  if (seriesId) {
    lines.push(unit ? `Series: ${seriesId} (${unit})` : `Series: ${seriesId}`);
  }

  const summary = payload?.summary;
  if (summary) {
    lines.push(
      `Periods: ${summary.period_count ?? 0} | Revised: ${summary.revised_period_count ?? 0} | Vintages: ${summary.vintage_count ?? 0} | Total revisions: ${summary.total_revisions ?? 0}`,
    );
  }

  const periods = payload?.periods ?? [];
  if (periods.length === 0) {
    lines.push("No periods found.");
    return `${lines.join("\n")}\n`;
  }

  const headers = [
    "obs_date",
    "first",
    "latest",
    "delta",
    "pct",
    "revs",
    "first_pub",
    "latest_pub",
  ];
  const rightAlign = new Set([1, 2, 3, 4, 5]);
  const rows = periods.map((p) => [
    p.obs_date,
    formatNumber(p.first_release?.value),
    formatNumber(p.latest_release?.value),
    formatSignedNumber(p.total_delta),
    formatPct(p.pct_revision),
    String(p.revision_count ?? 0),
    formatDateOnly(p.first_release?.published_at),
    formatDateOnly(p.latest_release?.published_at),
  ]);

  const widths = headers.map((header, idx) =>
    Math.max(header.length, ...rows.map((row) => row[idx].length)),
  );

  const formatRow = (cells) =>
    cells
      .map((cell, idx) =>
        rightAlign.has(idx)
          ? cell.padStart(widths[idx])
          : cell.padEnd(widths[idx]),
      )
      .join("  ");

  lines.push("");
  lines.push(formatRow(headers));
  lines.push(widths.map((w) => "-".repeat(w)).join("  "));
  for (const row of rows) {
    lines.push(formatRow(row));
  }
  return `${lines.join("\n")}\n`;
}

function getCompareSeriesIds(payload) {
  if (Array.isArray(payload?.series) && payload.series.length > 0) {
    return payload.series
      .map((item) => (typeof item === "string" ? item : item?.id))
      .filter((id) => typeof id === "string" && id.length > 0);
  }
  if (Array.isArray(payload?.rows) && payload.rows.length > 0) {
    return Object.keys(payload.rows[0].values ?? {});
  }
  return [];
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Formats a multi-series compare API response as an aligned plain-text table.
 */
export function formatCompareSeriesTable(payload) {
  const ids = getCompareSeriesIds(payload);
  const lines = [];
  if (ids.length > 0) {
    const meta = [
      `Series: ${ids.join(", ")}`,
      `Align: ${payload?.align ?? "union"}`,
      `Normalize: ${payload?.normalize ?? "none"}`,
    ];
    if (payload?.as_of) meta.push(`As of: ${payload.as_of}`);
    lines.push(meta.join(" | "));
  }

  const summary = payload?.summary;
  if (summary) {
    lines.push(
      `Rows: ${summary.row_count ?? 0} | Overlap: ${summary.overlap_count ?? 0} | Range: ${summary.first_obs ?? "—"} → ${summary.last_obs ?? "—"}`,
    );
  }

  const rows = payload?.rows ?? [];
  if (rows.length === 0) {
    lines.push("No rows found.");
    return `${lines.join("\n")}\n`;
  }

  const headers = ["obs_date", ...ids];
  const tableRows = rows.map((row) => [
    row.obs_date,
    ...ids.map((id) => formatNumber(row.values?.[id])),
  ]);
  const widths = headers.map((header, idx) =>
    Math.max(header.length, ...tableRows.map((row) => row[idx].length)),
  );
  const formatRow = (cells) =>
    cells
      .map((cell, idx) =>
        idx === 0 ? cell.padEnd(widths[idx]) : cell.padStart(widths[idx]),
      )
      .join("  ");

  lines.push("");
  lines.push(formatRow(headers));
  lines.push(widths.map((w) => "-".repeat(w)).join("  "));
  for (const row of tableRows) {
    lines.push(formatRow(row));
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Formats a multi-series compare API response as CSV.
 */
export function formatCompareSeriesCsv(payload) {
  const ids = getCompareSeriesIds(payload);
  const headers = ["obs_date", ...ids];
  const lines = [headers.map(csvCell).join(",")];
  for (const row of payload?.rows ?? []) {
    const cells = [
      row.obs_date,
      ...ids.map((id) => {
        const value = row.values?.[id];
        return value === null || value === undefined ? "" : value;
      }),
    ];
    lines.push(cells.map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

async function fetchOrThrow(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response.ok) {
    const body = await response.text();
    let detail = body.trim();
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed.error === "string") {
        detail = parsed.error;
      }
    } catch {
      // Keep raw response text.
    }
    throw new Error(`HTTP ${response.status} from ${url}${detail ? `: ${detail}` : ""}`);
  }
  return response;
}

/**
 * Executes the CLI with injectable fetch/streams for testability.
 * @param {string[]} argv
 * @param {{
 *   fetchImpl?: typeof globalThis.fetch;
 *   stdout?: { write(chunk: string): unknown };
 *   stderr?: { write(chunk: string): unknown };
 * }} [deps]
 */
export async function runCli(
  argv,
  {
    fetchImpl = globalThis.fetch,
    stdout = process.stdout,
    stderr = process.stderr,
  } = {},
) {
  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (error) {
    stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    stderr.write("Run `vintage --help` for usage.\n");
    return 1;
  }

  const { command, args, options } = parsed;
  if (options.help || !command || command === "help") {
    stdout.write(HELP_TEXT);
    return options.help || command === "help" ? 0 : 1;
  }

  try {
    if (command === "compare") {
      const id = args[0];
      if (!id) throw new Error("compare requires a <series_id> argument");
      if (!options.asOf) throw new Error("compare requires --as-of <date>");

      const asOfUrl = buildApiUrl("obs", [id], {
        ...options,
        history: false,
        format: "json",
      });
      const compareUrl = buildApiUrl("obs", [id], {
        ...options,
        asOf: options.toAsOf,
        history: false,
        format: "json",
      });

      const [asOfRes, compareRes] = await Promise.all([
        fetchOrThrow(asOfUrl, fetchImpl),
        fetchOrThrow(compareUrl, fetchImpl),
      ]);
      const [asOfPayload, comparePayload] = await Promise.all([
        asOfRes.json(),
        compareRes.json(),
      ]);

      const diff = diffObservations(
        asOfPayload.observations ?? [],
        comparePayload.observations ?? [],
        { asOf: options.asOf, compareTo: options.toAsOf },
      );

      stdout.write(
        `${JSON.stringify(
          {
            series_id: id,
            unit: comparePayload.series?.unit ?? asOfPayload.series?.unit ?? null,
            ...diff,
          },
          null,
          2,
        )}\n`,
      );
      return 0;
    }

    const url = buildApiUrl(command, args, options);
    const response = await fetchOrThrow(url, fetchImpl);
    if (command === "revisions" && options.format === "table") {
      const payload = await response.json();
      stdout.write(formatRevisionTable(payload));
      return 0;
    }
    if (command === "compare-series" && options.format === "table") {
      const payload = await response.json();
      stdout.write(formatCompareSeriesTable(payload));
      return 0;
    }
    if (command === "compare-series" && options.format === "csv") {
      const payload = await response.json();
      stdout.write(formatCompareSeriesCsv(payload));
      return 0;
    }
    const text = await response.text();
    stdout.write(text.endsWith("\n") ? text : `${text}\n`);
    return 0;
  } catch (error) {
    stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
