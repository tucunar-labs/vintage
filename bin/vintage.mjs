#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_BASE_URL = "https://vintage-gray-one.vercel.app";

export const HELP_TEXT = `vintage — point-in-time macroeconomic data CLI

Usage:
  vintage <command> [arguments] [options]

Commands:
  list                        List all archived macroeconomic series
  search <query>              Search series by id, name, or source
  get <series_id>             Show metadata and latest observations for a series
  obs <series_id>             Query observations (point-in-time or full history)
  vintages <series_id>        List every archived publication date for a series
  compare <series_id>         Compare revisions between --as-of and --to-as-of (or latest)
  help                        Show this help message

Options:
  --base-url <url>            API base URL (env: VINTAGE_BASE_URL, default: ${DEFAULT_BASE_URL})
  --as-of <date|timestamp>    Point-in-time cutoff for obs / compare
  --to-as-of <date|timestamp> Reference cutoff for compare (default: latest revision)
  --from <YYYY-MM-DD>         Lower bound on reference period
  --to <YYYY-MM-DD>           Upper bound on reference period
  --history                   Return all archived vintage rows (obs)
  --format <json|csv>         Output format for obs (default: json)
  --limit <n>                 Maximum rows per request
  --offset <n>                Pagination offset
  -h, --help                  Show this help message

Examples:
  vintage list
  vintage search ipc
  vintage obs imacec --as-of 2025-06-30
  vintage obs usd_clp --from 2025-01-01 --format csv
  vintage vintages ipc
  vintage compare ipc --as-of 2024-02-20
`;

const VALUE_FLAGS = new Set([
  "--base-url",
  "--as-of",
  "--to-as-of",
  "--from",
  "--to",
  "--format",
  "--limit",
  "--offset",
]);

const BOOLEAN_FLAGS = new Set(["--history", "--help", "-h"]);

/**
 * Parses CLI argv tokens into a command, positional args, and options.
 */
export function parseCliArgs(argv) {
  const positionals = [];
  const options = {
    baseUrl: process.env.VINTAGE_BASE_URL || DEFAULT_BASE_URL,
    asOf: null,
    toAsOf: null,
    from: null,
    to: null,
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
        case "--format":
          if (value !== "json" && value !== "csv") {
            throw new Error(`Invalid --format '${value}' (expected 'json' or 'csv')`);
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

/**
 * Builds the REST API URL for a given CLI command.
 */
export function buildApiUrl(command, args, options) {
  const base = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);

  switch (command) {
    case "list":
      return `${base}/api/series`;
    case "search": {
      const query = args.join(" ").trim();
      if (!query) throw new Error("search requires a <query> argument");
      const url = new URL(`${base}/api/series`);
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
      const url = new URL(`${base}/api/series/${encodeURIComponent(id)}/observations`);
      if (options.asOf) url.searchParams.set("as_of", options.asOf);
      if (options.from) url.searchParams.set("from", options.from);
      if (options.to) url.searchParams.set("to", options.to);
      if (options.history) url.searchParams.set("history", "true");
      if (options.format && options.format !== "json") {
        url.searchParams.set("format", options.format);
      }
      if (options.limit !== null) url.searchParams.set("limit", String(options.limit));
      if (options.offset !== null) url.searchParams.set("offset", String(options.offset));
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
