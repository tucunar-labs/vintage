import type { Frequency, SeriesSummary } from "./types";

export const VALID_FREQUENCIES = [
  "daily",
  "weekly",
  "monthly",
  "quarterly",
  "annual",
] as const satisfies ReadonlyArray<Frequency>;

const VALID_FREQUENCY_SET: ReadonlySet<string> = new Set(VALID_FREQUENCIES);

export interface SeriesCatalogFilters {
  source?: string | null;
  frequency?: Frequency | null;
  q?: string | null;
}

export interface NormalizedSeriesFilters {
  source: string | null;
  frequency: Frequency | null;
  q: string | null;
}

export type SeriesFilterable = Pick<SeriesSummary, "id" | "name" | "source" | "frequency"> & {
  description?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Parses and validates catalog query filter parameters (`source`, `frequency`, `q`).
 * Empty or whitespace-only values are normalized to `null` (unset).
 * `frequency` is validated case-insensitively against the closed enum.
 */
export function parseSeriesFilters(raw: {
  source?: string | null;
  frequency?: string | null;
  q?: string | null;
}): { ok: true; value: NormalizedSeriesFilters } | { ok: false; error: string } {
  const source = raw.source?.trim() || null;
  const q = raw.q?.trim() || null;
  const rawFrequency = raw.frequency?.trim().toLowerCase() || null;

  let frequency: Frequency | null = null;
  if (rawFrequency !== null) {
    if (!VALID_FREQUENCY_SET.has(rawFrequency)) {
      return {
        ok: false,
        error: `frequency must be one of: ${VALID_FREQUENCIES.join(", ")}`,
      };
    }
    frequency = rawFrequency as Frequency;
  }

  return { ok: true, value: { source, frequency, q } };
}

export function hasSeriesFilters(filters: SeriesCatalogFilters): boolean {
  return Boolean(filters.source?.trim() || filters.frequency || filters.q?.trim());
}

/**
 * Escapes LIKE/ILIKE wildcard characters (`\`, `%`, `_`) for Postgres pattern matching.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function getSeriesDescription(series: SeriesFilterable): string {
  const metaDesc = series.metadata?.description;
  if (typeof metaDesc === "string") return metaDesc;
  if (typeof series.description === "string") return series.description;
  return "";
}

function getSeriesInstitution(series: SeriesFilterable): string {
  const metaInstitution = series.metadata?.institution;
  return typeof metaInstitution === "string" ? metaInstitution : "";
}

/**
 * Returns `true` when a catalog entry satisfies all active filters.
 * - `frequency`: exact case-insensitive match
 * - `source`: case-insensitive substring match against `source` or `metadata.institution`
 * - `q`: case-insensitive substring match against `id`, `name`, `description` (or `metadata.description`), or `source`
 */
export function matchesSeriesFilters(
  series: SeriesFilterable,
  filters: SeriesCatalogFilters,
): boolean {
  if (filters.frequency) {
    if (series.frequency.toLowerCase() !== filters.frequency.toLowerCase()) {
      return false;
    }
  }

  const sourceNeedle = filters.source?.trim().toLowerCase();
  if (sourceNeedle) {
    const sourceMatch = series.source.toLowerCase().includes(sourceNeedle);
    const institutionMatch = getSeriesInstitution(series)
      .toLowerCase()
      .includes(sourceNeedle);
    if (!sourceMatch && !institutionMatch) {
      return false;
    }
  }

  const queryNeedle = filters.q?.trim().toLowerCase();
  if (queryNeedle) {
    const idMatch = series.id.toLowerCase().includes(queryNeedle);
    const nameMatch = series.name.toLowerCase().includes(queryNeedle);
    const sourceMatch = series.source.toLowerCase().includes(queryNeedle);
    const descMatch = getSeriesDescription(series).toLowerCase().includes(queryNeedle);
    if (!idMatch && !nameMatch && !sourceMatch && !descMatch) {
      return false;
    }
  }

  return true;
}

/**
 * Pure filter over a list of series catalog entries. Preserves input order.
 */
export function filterSeries<T extends SeriesFilterable>(
  series: ReadonlyArray<T>,
  filters: SeriesCatalogFilters = {},
): T[] {
  if (!hasSeriesFilters(filters)) {
    return [...series];
  }
  return series.filter((item) => matchesSeriesFilters(item, filters));
}
