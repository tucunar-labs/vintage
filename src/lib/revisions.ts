import type { ObservationRecord } from "./types";

export type RevisionInputRow = Pick<
  ObservationRecord,
  "obs_date" | "value" | "published_at"
>;

export interface ReleasePoint {
  published_at: string;
  value: number;
}

export interface VintageSnapshot {
  published_at: string;
  value: number;
  delta_from_previous: number | null;
  delta_from_first: number;
}

export interface PeriodRevision {
  obs_date: string;
  first_release: ReleasePoint;
  latest_release: ReleasePoint;
  total_delta: number;
  pct_revision: number | null;
  revision_count: number;
  revised: boolean;
  vintages: VintageSnapshot[];
}

export interface RevisionSummary {
  period_count: number;
  revised_period_count: number;
  vintage_count: number;
  total_revisions: number;
  max_abs_delta: number | null;
  mean_abs_delta: number | null;
}

export interface RevisionMatrix {
  vintages: string[];
  periods: PeriodRevision[];
  summary: RevisionSummary;
}

function normalizePublishedAt(value: string): string {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}

function comparePublishedAt(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) {
    return ta - tb;
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Pure computation of a point-in-time Revision Triangle / Release Matrix from
 * archived observation history rows. Input rows may arrive in any order; the
 * output orders vintage columns chronologically and periods by `obs_date`.
 *
 * `revision_count` counts value changes between consecutive snapshots for the
 * same reference period (unchanged re-snapshots do not increment it).
 */
export function buildRevisionMatrix(
  history: ReadonlyArray<RevisionInputRow>,
): RevisionMatrix {
  if (history.length === 0) {
    return {
      vintages: [],
      periods: [],
      summary: {
        period_count: 0,
        revised_period_count: 0,
        vintage_count: 0,
        total_revisions: 0,
        max_abs_delta: null,
        mean_abs_delta: null,
      },
    };
  }

  const allVintages = new Set<string>();
  const byPeriod = new Map<string, Map<string, number>>();

  for (const row of history) {
    const publishedAt = normalizePublishedAt(row.published_at);
    allVintages.add(publishedAt);

    let periodMap = byPeriod.get(row.obs_date);
    if (!periodMap) {
      periodMap = new Map<string, number>();
      byPeriod.set(row.obs_date, periodMap);
    }
    periodMap.set(publishedAt, Number(row.value));
  }

  const vintages = Array.from(allVintages).sort(comparePublishedAt);
  const sortedDates = Array.from(byPeriod.keys()).sort();

  const periods: PeriodRevision[] = [];
  let revisedPeriodCount = 0;
  let totalRevisions = 0;
  let maxAbsDelta = 0;
  let sumAbsDelta = 0;

  for (const obsDate of sortedDates) {
    const periodMap = byPeriod.get(obsDate)!;
    const orderedKeys = Array.from(periodMap.keys()).sort(comparePublishedAt);

    const firstKey = orderedKeys[0];
    const firstValue = periodMap.get(firstKey)!;
    const lastKey = orderedKeys[orderedKeys.length - 1];
    const lastValue = periodMap.get(lastKey)!;

    const snapshots: VintageSnapshot[] = [];
    let revisionCount = 0;
    let prevValue: number | null = null;

    for (const publishedAt of orderedKeys) {
      const value = periodMap.get(publishedAt)!;
      const deltaFromPrevious = prevValue === null ? null : value - prevValue;
      if (prevValue !== null && value !== prevValue) {
        revisionCount += 1;
      }
      snapshots.push({
        published_at: publishedAt,
        value,
        delta_from_previous: deltaFromPrevious,
        delta_from_first: value - firstValue,
      });
      prevValue = value;
    }

    const totalDelta = lastValue - firstValue;
    const absDelta = Math.abs(totalDelta);
    const pctRevision =
      firstValue === 0 ? null : (totalDelta / Math.abs(firstValue)) * 100;
    const revised = revisionCount > 0;

    if (revised) revisedPeriodCount += 1;
    totalRevisions += revisionCount;
    if (absDelta > maxAbsDelta) maxAbsDelta = absDelta;
    sumAbsDelta += absDelta;

    periods.push({
      obs_date: obsDate,
      first_release: { published_at: firstKey, value: firstValue },
      latest_release: { published_at: lastKey, value: lastValue },
      total_delta: totalDelta,
      pct_revision: pctRevision,
      revision_count: revisionCount,
      revised,
      vintages: snapshots,
    });
  }

  return {
    vintages,
    periods,
    summary: {
      period_count: periods.length,
      revised_period_count: revisedPeriodCount,
      vintage_count: vintages.length,
      total_revisions: totalRevisions,
      max_abs_delta: maxAbsDelta,
      mean_abs_delta: sumAbsDelta / periods.length,
    },
  };
}
