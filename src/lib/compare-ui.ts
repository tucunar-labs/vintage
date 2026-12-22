import {
  type AlignMode,
  type AlignedRow,
  MAX_COMPARE_SERIES,
  MIN_COMPARE_SERIES,
  type NormalizeMode,
} from "./multi-series";

export type CompareExportFormat = "csv" | "json";

export const NULL_PLACEHOLDER = "—";
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface CompareQueryInput {
  seriesIds: ReadonlyArray<string>;
  align?: AlignMode;
  normalize?: NormalizeMode;
  asOf?: string | null;
  from?: string | null;
  to?: string | null;
  limit?: number;
  format?: CompareExportFormat;
}

export type CompareSelectionValidation =
  | { ok: true; ids: string[] }
  | {
      ok: false;
      code: "empty_id" | "duplicate" | "too_few" | "too_many";
      error: string;
    };

export interface FormattedCompareCell {
  seriesId: string;
  rawValue: number | null;
  displayValue: string;
  isNull: boolean;
}

export interface FormattedCompareRow {
  obsDate: string;
  cells: FormattedCompareCell[];
}

export function isValidDateString(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Validates a list of series IDs for the Multi-Series Compare panel, enforcing
 * non-empty unique IDs within `[MIN_COMPARE_SERIES, MAX_COMPARE_SERIES]`.
 */
export function validateCompareSelection(
  rawIds: ReadonlyArray<string>,
): CompareSelectionValidation {
  const ids: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawIds) {
    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        ok: false,
        code: "empty_id",
        error: "Hay un identificador de serie vacío en la selección.",
      };
    }
    if (seen.has(trimmed)) {
      return {
        ok: false,
        code: "duplicate",
        error: `La serie “${trimmed}” ya está seleccionada.`,
      };
    }
    seen.add(trimmed);
    ids.push(trimmed);
  }

  if (ids.length < MIN_COMPARE_SERIES) {
    return {
      ok: false,
      code: "too_few",
      error: `Selecciona al menos ${MIN_COMPARE_SERIES} series para comparar (máx. ${MAX_COMPARE_SERIES}).`,
    };
  }

  if (ids.length > MAX_COMPARE_SERIES) {
    return {
      ok: false,
      code: "too_many",
      error: `Solo puedes comparar hasta ${MAX_COMPARE_SERIES} series a la vez.`,
    };
  }

  return { ok: true, ids };
}

/**
 * Toggles a series ID in a compare selection list while preserving order and
 * respecting the maximum bound.
 */
export function toggleCompareSeriesSelection(
  currentIds: ReadonlyArray<string>,
  seriesId: string,
  max: number = MAX_COMPARE_SERIES,
): string[] {
  const trimmed = seriesId.trim();
  if (!trimmed) return [...currentIds];

  if (currentIds.includes(trimmed)) {
    return currentIds.filter((id) => id !== trimmed);
  }

  if (currentIds.length >= max) {
    return [...currentIds];
  }

  return [...currentIds, trimmed];
}

/**
 * Chooses default unique series IDs for initial multi-series comparison,
 * preferring `preferredFirstId` and series that already have observations.
 */
export function getDefaultCompareSeriesIds(
  series: ReadonlyArray<{ id: string; observations: number }>,
  preferredFirstId = "",
  count: number = MIN_COMPARE_SERIES,
): string[] {
  const target = Math.max(0, Math.min(count, MAX_COMPARE_SERIES));
  if (target === 0 || series.length === 0) return [];

  const chosen: string[] = [];
  const push = (id: string) => {
    if (chosen.length >= target || !id || chosen.includes(id)) return;
    chosen.push(id);
  };

  if (preferredFirstId && series.some((item) => item.id === preferredFirstId)) {
    push(preferredFirstId);
  }

  for (const item of series) {
    if (item.observations > 0) push(item.id);
  }

  for (const item of series) {
    push(item.id);
  }

  return chosen;
}

/**
 * Validates optional `as_of`, `from`, and `to` date inputs (YYYY-MM-DD).
 */
export function validateCompareDateRange(input: {
  asOf?: string | null;
  from?: string | null;
  to?: string | null;
}): { ok: true } | { ok: false; error: string } {
  const asOf = input.asOf?.trim() || "";
  const from = input.from?.trim() || "";
  const to = input.to?.trim() || "";

  if (asOf && !isValidDateString(asOf)) {
    return {
      ok: false,
      error: "La fecha as_of debe tener formato válido YYYY-MM-DD.",
    };
  }
  if (from && !isValidDateString(from)) {
    return {
      ok: false,
      error: "La fecha desde (from) debe tener formato válido YYYY-MM-DD.",
    };
  }
  if (to && !isValidDateString(to)) {
    return {
      ok: false,
      error: "La fecha hasta (to) debe tener formato válido YYYY-MM-DD.",
    };
  }
  if (from && to && from > to) {
    return {
      ok: false,
      error: "La fecha desde (from) debe ser anterior o igual a hasta (to).",
    };
  }

  return { ok: true };
}

/**
 * Builds a relative `/api/v1/compare?...` URL for fetching or exporting
 * aligned multi-series observations. Throws if the series selection or dates
 * are invalid.
 */
export function buildCompareUrl(input: CompareQueryInput): string {
  const selection = validateCompareSelection(input.seriesIds);
  if (!selection.ok) {
    throw new Error(selection.error);
  }

  const dates = validateCompareDateRange({
    asOf: input.asOf,
    from: input.from,
    to: input.to,
  });
  if (!dates.ok) {
    throw new Error(dates.error);
  }

  const align: AlignMode = input.align ?? "union";
  const normalize: NormalizeMode = input.normalize ?? "none";

  const params = new URLSearchParams();
  params.set("series", selection.ids.join(","));
  params.set("align", align);
  params.set("normalize", normalize);

  const asOf = input.asOf?.trim();
  const from = input.from?.trim();
  const to = input.to?.trim();
  if (asOf) params.set("as_of", asOf);
  if (from) params.set("from", from);
  if (to) params.set("to", to);

  if (input.limit !== undefined) {
    if (!Number.isInteger(input.limit) || input.limit < 1) {
      throw new Error("limit must be a positive integer");
    }
    params.set("limit", String(input.limit));
  }

  if (input.format === "csv" || input.format === "json") {
    params.set("format", input.format);
  }

  return `/api/v1/compare?${params.toString()}`;
}

/**
 * Formats a single aligned cell value for display, returning `"—"` for null,
 * undefined, or non-finite values.
 */
export function formatCompareValue(
  value: number | null | undefined,
  options: { locale?: string; maximumFractionDigits?: number } = {},
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return NULL_PLACEHOLDER;
  }
  const normalized = Object.is(value, -0) ? 0 : value;
  const formatter = new Intl.NumberFormat(options.locale ?? "es-CL", {
    maximumFractionDigits: options.maximumFractionDigits ?? 2,
  });
  return formatter.format(normalized);
}

/**
 * Transforms aligned API rows into table-ready rows matching the requested
 * column order, normalizing missing or null entries to placeholders.
 */
export function formatCompareTableRows(
  rows: ReadonlyArray<AlignedRow>,
  seriesIds: ReadonlyArray<string>,
  options: { locale?: string; maximumFractionDigits?: number } = {},
): FormattedCompareRow[] {
  const formatter = new Intl.NumberFormat(options.locale ?? "es-CL", {
    maximumFractionDigits: options.maximumFractionDigits ?? 2,
  });

  return rows.map((row) => ({
    obsDate: row.obs_date,
    cells: seriesIds.map((seriesId) => {
      const hasValue = Object.prototype.hasOwnProperty.call(
        row.values,
        seriesId,
      );
      const raw = hasValue ? row.values[seriesId] : null;
      if (raw === null || raw === undefined || !Number.isFinite(raw)) {
        return {
          seriesId,
          rawValue: null,
          displayValue: NULL_PLACEHOLDER,
          isNull: true,
        };
      }
      const normalized = Object.is(raw, -0) ? 0 : raw;
      return {
        seriesId,
        rawValue: normalized,
        displayValue: formatter.format(normalized),
        isNull: false,
      };
    }),
  }));
}

/**
 * Builds the equivalent CLI command for reproducing the current comparison.
 */
export function buildCompareCliCommand(input: CompareQueryInput): string {
  const selection = validateCompareSelection(input.seriesIds);
  if (!selection.ok) return "";
  const parts = ["npx vintage compare-series", ...selection.ids];
  if (input.align && input.align !== "union") {
    parts.push(`--align ${input.align}`);
  }
  if (input.normalize && input.normalize !== "none") {
    parts.push(`--normalize ${input.normalize}`);
  }
  const asOf = input.asOf?.trim();
  const from = input.from?.trim();
  const to = input.to?.trim();
  if (asOf) parts.push(`--as-of ${asOf}`);
  if (from) parts.push(`--from ${from}`);
  if (to) parts.push(`--to ${to}`);
  parts.push("--format table");
  return parts.join(" ");
}
