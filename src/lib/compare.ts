import { normalizeAsOf } from "./dates";

export interface HistoryPoint {
  obs_date: string;
  value: number;
  published_at: string;
}

export interface RevisionEntry {
  obs_date: string;
  as_of_value: number;
  as_of_published_at: string;
  compare_value: number;
  compare_published_at: string;
  delta: number;
  pct_change: number | null;
}

export interface VintageComparison {
  as_of: string | null;
  compare_to: string | null;
  total_periods: number;
  overlapping_periods: number;
  unpublished_count: number;
  revised_count: number;
  max_abs_delta: number | null;
  mean_abs_delta: number | null;
  revisions: RevisionEntry[];
}

const DEFAULT_EPSILON = 1e-9;

function parseTimestamp(value: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid published_at timestamp: ${value}`);
  }
  return ms;
}

function round(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Pure point-in-time projection equivalent to the SQL query:
 *   SELECT DISTINCT ON (obs_date) ...
 *   WHERE published_at <= as_of
 *   ORDER BY obs_date ASC, published_at DESC
 */
export function projectAsOf(
  rows: ReadonlyArray<HistoryPoint>,
  asOf: string | null = null,
): HistoryPoint[] {
  const cutoffMs = asOf ? Date.parse(normalizeAsOf(asOf)) : Number.POSITIVE_INFINITY;
  const bestByDate = new Map<string, { row: HistoryPoint; ts: number }>();

  for (const row of rows) {
    const ts = parseTimestamp(row.published_at);
    if (ts > cutoffMs) continue;
    const current = bestByDate.get(row.obs_date);
    if (!current || ts > current.ts) {
      bestByDate.set(row.obs_date, { row, ts });
    }
  }

  return Array.from(bestByDate.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, entry]) => entry.row);
}

/**
 * Compares two already-projected point-in-time observation slices.
 * `asOfRows` represents the earlier snapshot and `compareRows` represents the
 * reference snapshot (usually the latest revision).
 */
export function compareObservations(
  asOfRows: ReadonlyArray<HistoryPoint>,
  compareRows: ReadonlyArray<HistoryPoint>,
  options: {
    asOf?: string | null;
    compareTo?: string | null;
    epsilon?: number;
  } = {},
): VintageComparison {
  const epsilon = options.epsilon ?? DEFAULT_EPSILON;
  const asOfMap = new Map<string, HistoryPoint>();
  for (const row of asOfRows) {
    asOfMap.set(row.obs_date, row);
  }

  const compareDates = new Set<string>();
  const revisions: RevisionEntry[] = [];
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
      const pctChange =
        Math.abs(known.value) > epsilon
          ? round((delta / Math.abs(known.value)) * 100, 4)
          : null;
      revisions.push({
        obs_date: latest.obs_date,
        as_of_value: known.value,
        as_of_published_at: known.published_at,
        compare_value: latest.value,
        compare_published_at: latest.published_at,
        delta: round(delta, 6),
        pct_change: pctChange,
      });
    }
  }

  revisions.sort((a, b) =>
    a.obs_date > b.obs_date ? -1 : a.obs_date < b.obs_date ? 1 : 0,
  );

  let maxAbsDelta: number | null = null;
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
    as_of: options.asOf ?? null,
    compare_to: options.compareTo ?? null,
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

/**
 * Projects raw history rows at `asOf` and `compareTo` (default: latest) and
 * returns a structured summary of revisions and unpublished periods.
 */
export function compareVintages(
  rows: ReadonlyArray<HistoryPoint>,
  asOf: string | null,
  compareTo: string | null = null,
  epsilon = DEFAULT_EPSILON,
): {
  asKnown: HistoryPoint[];
  reference: HistoryPoint[];
  comparison: VintageComparison;
} {
  const reference = projectAsOf(rows, compareTo);
  const asKnown = projectAsOf(rows, asOf);
  const comparison = compareObservations(asKnown, reference, {
    asOf,
    compareTo,
    epsilon,
  });
  return { asKnown, reference, comparison };
}
