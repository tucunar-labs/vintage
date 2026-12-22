import type { ObservationRecord } from "./types";

export const MIN_COMPARE_SERIES = 2;
export const MAX_COMPARE_SERIES = 5;

export type AlignMode = "union" | "intersection";
export type NormalizeMode = "none" | "index100";

export type SeriesObservationPoint = Pick<
  ObservationRecord,
  "obs_date" | "value"
>;

export interface SeriesObservationInput {
  id: string;
  observations: ReadonlyArray<SeriesObservationPoint>;
}

export interface AlignSeriesOptions {
  mode?: AlignMode;
  normalize?: NormalizeMode;
}

export interface AlignedRow {
  obs_date: string;
  values: Record<string, number | null>;
}

export interface BasePointInfo {
  obs_date: string;
  value: number;
}

export interface AlignedSeriesSummary {
  series_count: number;
  row_count: number;
  first_obs: string | null;
  last_obs: string | null;
  overlap_count: number;
}

export interface AlignedSeriesResult {
  series_ids: string[];
  mode: AlignMode;
  normalize: NormalizeMode;
  base: Record<string, BasePointInfo | null>;
  rows: AlignedRow[];
  summary: AlignedSeriesSummary;
}

function round(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Parses a comma-separated `series` query parameter into 2-5 unique series IDs.
 */
export function parseCompareSeries(
  raw: string | null,
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (!raw || !raw.trim()) {
    return {
      ok: false,
      error: `series query parameter is required (${MIN_COMPARE_SERIES}-${MAX_COMPARE_SERIES} comma-separated ids)`,
    };
  }

  const ids = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (ids.length < MIN_COMPARE_SERIES || ids.length > MAX_COMPARE_SERIES) {
    return {
      ok: false,
      error: `series must specify between ${MIN_COMPARE_SERIES} and ${MAX_COMPARE_SERIES} ids`,
    };
  }

  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      return { ok: false, error: `Duplicate series id: ${id}` };
    }
    seen.add(id);
  }

  return { ok: true, value: ids };
}

/**
 * Pure alignment of 2-5 observation series on either the union or intersection
 * of their `obs_date` values. When `normalize: "index100"` is requested, each
 * series is rebased to 100 at its first non-null aligned point (if that base
 * value is non-zero and finite; otherwise its normalized values are `null`).
 */
export function alignSeriesObservations(
  seriesList: ReadonlyArray<SeriesObservationInput>,
  options: AlignSeriesOptions = {},
): AlignedSeriesResult {
  const mode: AlignMode = options.mode ?? "union";
  const normalize: NormalizeMode = options.normalize ?? "none";

  if (
    seriesList.length < MIN_COMPARE_SERIES ||
    seriesList.length > MAX_COMPARE_SERIES
  ) {
    throw new Error(
      `alignSeriesObservations requires between ${MIN_COMPARE_SERIES} and ${MAX_COMPARE_SERIES} series`,
    );
  }

  if (mode !== "union" && mode !== "intersection") {
    throw new Error(`Invalid align mode: ${String(mode)}`);
  }

  if (normalize !== "none" && normalize !== "index100") {
    throw new Error(`Invalid normalize mode: ${String(normalize)}`);
  }

  const seriesIds: string[] = [];
  const seenIds = new Set<string>();
  const valueMaps: Map<string, number>[] = [];

  for (const entry of seriesList) {
    if (!entry.id || !entry.id.trim()) {
      throw new Error("Series id must be a non-empty string");
    }
    if (seenIds.has(entry.id)) {
      throw new Error(`Duplicate series id: ${entry.id}`);
    }
    seenIds.add(entry.id);
    seriesIds.push(entry.id);

    const map = new Map<string, number>();
    for (const obs of entry.observations) {
      map.set(obs.obs_date, Number(obs.value));
    }
    valueMaps.push(map);
  }

  let alignedDates: string[];
  if (mode === "union") {
    const unionSet = new Set<string>();
    for (const map of valueMaps) {
      for (const obsDate of map.keys()) {
        unionSet.add(obsDate);
      }
    }
    alignedDates = Array.from(unionSet).sort();
  } else {
    const firstMap = valueMaps[0];
    const commonDates: string[] = [];
    for (const obsDate of firstMap.keys()) {
      if (valueMaps.every((map) => map.has(obsDate))) {
        commonDates.push(obsDate);
      }
    }
    alignedDates = commonDates.sort();
  }

  const base: Record<string, BasePointInfo | null> = {};
  for (let i = 0; i < seriesIds.length; i += 1) {
    const id = seriesIds[i];
    if (normalize !== "index100") {
      base[id] = null;
      continue;
    }

    const map = valueMaps[i];
    let found: BasePointInfo | null = null;
    for (const obsDate of alignedDates) {
      const value = map.get(obsDate);
      if (value !== undefined) {
        if (Number.isFinite(value) && value !== 0) {
          found = { obs_date: obsDate, value };
        }
        break;
      }
    }
    base[id] = found;
  }

  const rows: AlignedRow[] = [];
  let overlapCount = 0;

  for (const obsDate of alignedDates) {
    const values: Record<string, number | null> = {};
    let allPresent = true;

    for (let i = 0; i < seriesIds.length; i += 1) {
      const id = seriesIds[i];
      const raw = valueMaps[i].get(obsDate);
      if (raw === undefined) {
        allPresent = false;
        values[id] = null;
        continue;
      }

      if (normalize === "index100") {
        const seriesBase = base[id];
        if (!seriesBase || !Number.isFinite(raw)) {
          values[id] = null;
        } else {
          values[id] = round((raw / seriesBase.value) * 100);
        }
      } else {
        values[id] = raw;
      }
    }

    if (allPresent) overlapCount += 1;
    rows.push({ obs_date: obsDate, values });
  }

  return {
    series_ids: seriesIds,
    mode,
    normalize,
    base,
    rows,
    summary: {
      series_count: seriesIds.length,
      row_count: rows.length,
      first_obs: rows[0]?.obs_date ?? null,
      last_obs: rows[rows.length - 1]?.obs_date ?? null,
      overlap_count: overlapCount,
    },
  };
}
