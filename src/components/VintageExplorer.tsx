"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import MultiSeriesComparePanel from "@/components/MultiSeriesComparePanel";
import {
  buildCatalogEmptyMessage,
  collectCatalogSources,
  createEmptySeriesFilters,
  filterSeries,
  formatCatalogCountLabel,
  formatFrequencyLabel,
  hasSeriesFilters,
  type NormalizedSeriesFilters,
  VALID_FREQUENCIES,
} from "@/lib/catalog";
import { compareVintages } from "@/lib/compare";
import { formatDate, formatMonth } from "@/lib/format";
import { buildRevisionMatrix } from "@/lib/revisions";
import type { Frequency, SeriesSummary } from "@/lib/types";

export interface HistoryRow {
  obs_date: string;
  value: number;
  published_at: string;
}

interface Point {
  date: string;
  value: number;
}

const CHART = { w: 920, h: 340, padL: 68, padR: 20, padT: 18, padB: 34 };
const MAX_SLIDER_STEPS = 400;

const numberFormat = new Intl.NumberFormat("es-CL", {
  maximumFractionDigits: 2,
});
function formatNumber(value: number): string {
  return numberFormat.format(value);
}

function sample<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  const out: T[] = [];
  for (let i = 0; i < max; i += 1) {
    out.push(items[Math.round((i * (items.length - 1)) / (max - 1))]);
  }
  return Array.from(new Set(out));
}

function downsample(points: Point[], max = 1400): Point[] {
  if (points.length <= max) return points;
  return sample(points, max);
}

function buildPath(
  points: Point[],
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): string {
  if (points.length === 0) return "";
  const innerW = CHART.w - CHART.padL - CHART.padR;
  const innerH = CHART.h - CHART.padT - CHART.padB;
  const span = Math.max(1, xMax - xMin);
  const ySpan = Math.max(1e-9, yMax - yMin);
  let path = "";
  points.forEach((point, index) => {
    const t = Date.parse(`${point.date}T00:00:00Z`);
    const x = CHART.padL + ((t - xMin) / span) * innerW;
    const y = CHART.padT + innerH - ((point.value - yMin) / ySpan) * innerH;
    path += `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)} `;
  });
  return path.trim();
}

export default function VintageExplorer({
  series,
  dbError,
  initialSeriesId = "",
  initialRows = [],
}: {
  series: SeriesSummary[];
  dbError: string | null;
  initialSeriesId?: string;
  initialRows?: HistoryRow[];
}) {
  const firstWithData = series.find((item) => item.observations > 0);
  const fallbackId = firstWithData?.id ?? series[0]?.id ?? "";
  const [selectedId, setSelectedId] = useState(initialSeriesId || fallbackId);
  const [filters, setFilters] = useState<NormalizedSeriesFilters>(() =>
    createEmptySeriesFilters(),
  );
  const [rows, setRows] = useState<HistoryRow[]>(initialRows);
  const skipFirstFetch = useRef(
    initialRows.length > 0 && initialSeriesId.length > 0,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [explorerTab, setExplorerTab] = useState<"single" | "multi">("single");
  const [stepIndex, setStepIndex] = useState(0);
  const [showRevisions, setShowRevisions] = useState(true);
  const [revisionTab, setRevisionTab] = useState<"compare" | "matrix">(
    "compare",
  );
  const [sortBy, setSortBy] = useState<"date" | "delta">("date");
  const [matrixSortBy, setMatrixSortBy] = useState<"date" | "delta" | "count">(
    "date",
  );
  const [matrixOnlyRevised, setMatrixOnlyRevised] = useState(false);
  const [showAllMatrixRows, setShowAllMatrixRows] = useState(false);
  const [expandedPeriod, setExpandedPeriod] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [origin, setOrigin] = useState("https://vintage-gray-one.vercel.app");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const sourceOptions = useMemo(() => collectCatalogSources(series), [series]);

  const filtersActive = useMemo(() => hasSeriesFilters(filters), [filters]);

  const filtered = useMemo(
    () => filterSeries(series, filters),
    [series, filters],
  );

  const countLabel = useMemo(
    () => formatCatalogCountLabel(filtered.length, series.length),
    [filtered.length, series.length],
  );

  const emptyMessage = useMemo(
    () => buildCatalogEmptyMessage(filters, series.length),
    [filters, series.length],
  );

  function resetFilters() {
    setFilters(createEmptySeriesFilters());
  }

  const selected = series.find((item) => item.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId) return;

    // The initial series is rendered on the server, so the first view costs
    // zero API calls.
    if (skipFirstFetch.current && selectedId === initialSeriesId) {
      skipFirstFetch.current = false;
      appliedRef.current = false;
      return;
    }

    const controller = new AbortController();
    appliedRef.current = false;
    setLoading(true);
    setError(null);

    const from = new Date();
    from.setUTCFullYear(from.getUTCFullYear() - 6);
    const fromParam = from.toISOString().slice(0, 10);

    fetch(
      `/api/series/${selectedId}/observations?history=true&from=${fromParam}&limit=20000`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (response.status === 429) {
          throw new Error(
            "Se alcanzó el límite de consultas de la API. Espera un momento e inténtalo de nuevo.",
          );
        }
        if (!response.ok) {
          throw new Error(`No se pudo cargar la serie (HTTP ${response.status}).`);
        }
        return (await response.json()) as { observations: HistoryRow[] };
      })
      .then((data) => setRows(data.observations ?? []))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [selectedId, initialSeriesId]);

  const vintages = useMemo(
    () => Array.from(new Set(rows.map((row) => row.published_at))).sort(),
    [rows],
  );

  const steps = useMemo(() => sample(vintages, MAX_SLIDER_STEPS), [vintages]);
  const appliedRef = useRef(false);

  // Applies the deep-link (/ ?as_of=2024-06-30) or defaults to the latest
  // vintage, once per loaded series.
  useEffect(() => {
    if (appliedRef.current || steps.length === 0) return;
    appliedRef.current = true;
    const param = new URLSearchParams(window.location.search).get("as_of");
    if (param) {
      const target = param.slice(0, 10);
      const found = steps.findIndex((value) => value.slice(0, 10) > target);
      setStepIndex(found === -1 ? steps.length - 1 : Math.max(0, found - 1));
      return;
    }
    setStepIndex(steps.length - 1);
  }, [steps]);

  const safeIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const asOf = steps[safeIndex] ?? null;

  const { today, asKnown, comparison } = useMemo(() => {
    const result = compareVintages(rows, asOf, null);
    return {
      today: result.reference,
      asKnown: result.asKnown,
      comparison: result.comparison,
    };
  }, [rows, asOf]);

  const displayedRevisions = useMemo(() => {
    const list = [...comparison.revisions];
    if (sortBy === "delta") {
      list.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    }
    return list.slice(0, 25);
  }, [comparison.revisions, sortBy]);

  const revisionMatrix = useMemo(() => buildRevisionMatrix(rows), [rows]);

  const filteredMatrixPeriods = useMemo(() => {
    const base = matrixOnlyRevised
      ? revisionMatrix.periods.filter((period) => period.revised)
      : revisionMatrix.periods;
    const list = [...base];
    if (matrixSortBy === "delta") {
      list.sort((a, b) => Math.abs(b.total_delta) - Math.abs(a.total_delta));
    } else if (matrixSortBy === "count") {
      list.sort(
        (a, b) =>
          b.revision_count - a.revision_count ||
          Math.abs(b.total_delta) - Math.abs(a.total_delta),
      );
    } else {
      list.sort((a, b) => b.obs_date.localeCompare(a.obs_date));
    }
    return list;
  }, [revisionMatrix.periods, matrixOnlyRevised, matrixSortBy]);

  const displayedMatrixPeriods = useMemo(
    () =>
      showAllMatrixRows
        ? filteredMatrixPeriods
        : filteredMatrixPeriods.slice(0, 25),
    [filteredMatrixPeriods, showAllMatrixRows],
  );

  const asOfDate = asOf ? asOf.slice(0, 10) : null;
  const encodedId = encodeURIComponent(selectedId);
  const exportCsvUrl = asOfDate
    ? `/api/v1/series/${encodedId}/export?format=csv&as_of=${encodeURIComponent(asOfDate)}`
    : `/api/v1/series/${encodedId}/export?format=csv`;
  const exportJsonUrl = asOfDate
    ? `/api/v1/series/${encodedId}/export?format=json&as_of=${encodeURIComponent(asOfDate)}`
    : `/api/v1/series/${encodedId}/export?format=json`;
  const deepLinkUrl = asOfDate ? `${origin}/?as_of=${asOfDate}` : origin;
  const curlCommand = asOfDate
    ? `curl "${origin}/api/series/${selectedId}/observations?as_of=${asOfDate}"`
    : `curl "${origin}/api/series/${selectedId}/observations"`;
  const cliCommand = asOfDate
    ? `npx vintage compare ${selectedId} --as-of ${asOfDate}`
    : `npx vintage obs ${selectedId}`;
  const mcpSnippet = asOfDate
    ? JSON.stringify(
        {
          tool: "compare_vintages",
          arguments: { series_id: selectedId, as_of: asOfDate },
        },
        null,
        2,
      )
    : JSON.stringify(
        { tool: "get_observations", arguments: { series_id: selectedId } },
        null,
        2,
      );

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  }

  const domains = useMemo(() => {
    if (today.length === 0) return null;
    const values = today.map((point) => point.value);
    let yMin = Math.min(...values);
    let yMax = Math.max(...values);
    if (yMin === yMax) {
      yMin -= 1;
      yMax += 1;
    }
    const pad = (yMax - yMin) * 0.06;
    return {
      yMin: yMin - pad,
      yMax: yMax + pad,
      xMin: Date.parse(`${today[0].obs_date}T00:00:00Z`),
      xMax: Date.parse(`${today[today.length - 1].obs_date}T00:00:00Z`),
    };
  }, [today]);

  const todayPoints: Point[] = useMemo(
    () => today.map((item) => ({ date: item.obs_date, value: item.value })),
    [today],
  );
  const asKnownPoints: Point[] = useMemo(
    () => asKnown.map((item) => ({ date: item.obs_date, value: item.value })),
    [asKnown],
  );

  const yTicks = domains
    ? Array.from({ length: 5 }, (_, index) => {
        const ratio = index / 4;
        return domains.yMin + ratio * (domains.yMax - domains.yMin);
      })
    : [];

  const lastToday = todayPoints[todayPoints.length - 1];
  const lastKnown = asKnownPoints[asKnownPoints.length - 1];

  return (
    <div className="panel">
      <h2>Explorador de vintages</h2>
      <p className="hint">
        Elige una serie y mueve el control de fecha para ver qué valor se conocía
        en cada momento, frente a la serie revisada de hoy.
      </p>

      {dbError ? (
        <p className="status error">
          No hay conexión con la base de datos todavía. El explorador estará
          disponible cuando la ingesta cargue datos.
        </p>
      ) : null}

      <div
        className="revision-tabs explorer-tabs"
        role="tablist"
        aria-label="Modo del explorador"
      >
        <button
          type="button"
          id="explorer-tab-single"
          role="tab"
          aria-selected={explorerTab === "single"}
          aria-controls="explorer-panel-single"
          className="chip-btn tab-btn"
          onClick={() => setExplorerTab("single")}
        >
          Serie individual
        </button>
        <button
          type="button"
          id="explorer-tab-multi"
          role="tab"
          aria-selected={explorerTab === "multi"}
          aria-controls="explorer-panel-multi"
          className="chip-btn tab-btn"
          onClick={() => setExplorerTab("multi")}
        >
          Comparar series
        </button>
      </div>

      {explorerTab === "multi" ? (
        <div
          id="explorer-panel-multi"
          role="tabpanel"
          aria-labelledby="explorer-tab-multi"
        >
          <MultiSeriesComparePanel
            series={series}
            preferredSeriesId={selectedId}
            origin={origin}
          />
        </div>
      ) : (
        <div
          id="explorer-panel-single"
          role="tabpanel"
          aria-labelledby="explorer-tab-single"
        >
          <div
            className="catalog-filter-bar"
            role="search"
            aria-label="Filtrar catálogo de series"
          >
            <div className="catalog-filter-controls">
              <label className="catalog-filter-field catalog-filter-search">
                <span className="compare-control-label">Buscar</span>
                <input
                  className="search catalog-filter-input"
                  type="search"
                  placeholder="Nombre, id, fuente o descripción…"
                  value={filters.q ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFilters((current) => ({
                      ...current,
                      q: value || null,
                    }));
                  }}
                  aria-label="Buscar series"
                />
              </label>

              <label className="catalog-filter-field">
                <span className="compare-control-label">Frecuencia</span>
                <select
                  className="catalog-filter-select"
                  value={filters.frequency ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFilters((current) => ({
                      ...current,
                      frequency: (value || null) as Frequency | null,
                    }));
                  }}
                  aria-label="Filtrar por frecuencia"
                >
                  <option value="">Todas</option>
                  {VALID_FREQUENCIES.map((freq) => (
                    <option key={freq} value={freq}>
                      {formatFrequencyLabel(freq)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="catalog-filter-field">
                <span className="compare-control-label">Fuente</span>
                <select
                  className="catalog-filter-select"
                  value={filters.source ?? ""}
                  disabled={sourceOptions.length === 0}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFilters((current) => ({
                      ...current,
                      source: value || null,
                    }));
                  }}
                  aria-label="Filtrar por fuente"
                >
                  <option value="">Todas</option>
                  {sourceOptions.map((source) => (
                    <option key={source} value={source}>
                      {source}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="catalog-filter-meta">
              <span
                className="status catalog-filter-count"
                aria-live="polite"
              >
                {countLabel}
              </span>
              <button
                type="button"
                className="chip-btn"
                disabled={!filtersActive}
                onClick={resetFilters}
              >
                Limpiar filtros
              </button>
            </div>
          </div>

      {filtered.length > 0 ? (
        <div className="series-list">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              className="series-item"
              aria-pressed={item.id === selectedId}
              onClick={() => {
                setSelectedId(item.id);
                setExpandedPeriod(null);
                setShowAllMatrixRows(false);
              }}
            >
              <span className="name">{item.name}</span>
              <span className="meta">
                {item.id} · {item.frequency} · {item.observations} obs ·{" "}
                {item.vintages} vintages
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="catalog-empty" role="status">
          <p className="status">{emptyMessage}</p>
          {filtersActive ? (
            <button
              type="button"
              className="chip-btn"
              onClick={resetFilters}
            >
              Restablecer filtros
            </button>
          ) : null}
        </div>
      )}

      {selected ? (
        <div style={{ marginTop: 20 }}>
          <div className="chart-head">
            <div>
              <h2>{selected.name}</h2>
              <div className="unit">
                {selected.unit} · fuente: {selected.source}
              </div>
            </div>
            <div className="status">
              {loading ? "Cargando…" : `${vintages.length} vintages archivados`}
            </div>
          </div>

          {error ? <p className="status error">{error}</p> : null}

          {domains ? (
            <>
              <div className="legend">
                <span className="today">Serie de hoy (última revisión)</span>
                <span className="asof">Conocida al {asOf ? formatDate(asOf) : "—"}</span>
              </div>
              <svg
                className="chart"
                viewBox={`0 0 ${CHART.w} ${CHART.h}`}
                role="img"
                aria-label={`Gráfico de ${selected.name}`}
              >
                {yTicks.map((tick) => {
                  const innerH = CHART.h - CHART.padT - CHART.padB;
                  const y =
                    CHART.padT +
                    innerH -
                    ((tick - domains.yMin) / (domains.yMax - domains.yMin)) *
                      innerH;
                  return (
                    <g key={tick}>
                      <line
                        className="grid-line"
                        x1={CHART.padL}
                        x2={CHART.w - CHART.padR}
                        y1={y}
                        y2={y}
                      />
                      <text
                        className="axis-text"
                        x={CHART.padL - 8}
                        y={y + 4}
                        textAnchor="end"
                      >
                        {formatNumber(tick)}
                      </text>
                    </g>
                  );
                })}

                {[todayPoints[0], todayPoints[Math.floor(todayPoints.length / 2)], lastToday]
                  .filter(Boolean)
                  .map((point, index) => {
                    const innerW = CHART.w - CHART.padL - CHART.padR;
                    const t = Date.parse(`${point.date}T00:00:00Z`);
                    const x =
                      CHART.padL +
                      ((t - domains.xMin) / (domains.xMax - domains.xMin)) *
                        innerW;
                    return (
                      <text
                        key={`${point.date}-${index}`}
                        className="axis-text"
                        x={x}
                        y={CHART.h - 12}
                        textAnchor={
                          index === 0
                            ? "start"
                            : index === 2
                              ? "end"
                              : "middle"
                        }
                      >
                        {formatMonth(
                          new Date(`${point.date}T00:00:00Z`),
                        )}
                      </text>
                    );
                  })}

                <path
                  d={buildPath(
                    downsample(todayPoints),
                    domains.xMin,
                    domains.xMax,
                    domains.yMin,
                    domains.yMax,
                  )}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1.6}
                  strokeOpacity={0.85}
                />
                <path
                  d={buildPath(
                    downsample(asKnownPoints),
                    domains.xMin,
                    domains.xMax,
                    domains.yMin,
                    domains.yMax,
                  )}
                  fill="none"
                  stroke="var(--accent-2)"
                  strokeWidth={2}
                />
              </svg>

              <div className="slider-row">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, steps.length - 1)}
                  value={safeIndex}
                  onChange={(event) => setStepIndex(Number(event.target.value))}
                  disabled={steps.length < 2}
                  aria-label="Fecha de conocimiento"
                />
                <span className="slider-date">
                  {asOf ? asOf.slice(0, 10) : "—"}
                </span>
              </div>

              <div className="cards">
                <div className="card">
                  <span className="label">Último dato publicado</span>
                  <span className="value">
                    {lastToday ? formatNumber(lastToday.value) : "—"}
                  </span>
                  <span className="sub">
                    {lastToday ? formatDate(lastToday.date) : ""}
                  </span>
                </div>
                <div className="card">
                  <span className="label">Conocido al {asOf ? formatDate(asOf) : "—"}</span>
                  <span className="value">
                    {lastKnown ? formatNumber(lastKnown.value) : "—"}
                  </span>
                  <span className="sub">
                    {lastKnown ? formatDate(lastKnown.date) : "sin datos"}
                  </span>
                </div>
                <div className="card">
                  <span className="label">Cobertura en el gráfico</span>
                  <span className="value">{today.length}</span>
                  <span className="sub">períodos (últimos 6 años)</span>
                </div>
                <div className="card">
                  <span className="label">Revisiones detectadas</span>
                  <span className="value">{comparison.revised_count}</span>
                  <span className="sub">
                    {comparison.revised_count > 0 && comparison.max_abs_delta !== null
                      ? `máx |Δ| ${formatNumber(comparison.max_abs_delta)}`
                      : comparison.unpublished_count > 0
                        ? `${comparison.unpublished_count} sin publicar aún`
                        : "sin cambios respecto a hoy"}
                  </span>
                </div>
              </div>

              <div className="revision-box">
                <div className="revision-head">
                  <div className="revision-tabs" role="tablist" aria-label="Vistas de revisiones">
                    <button
                      type="button"
                      id="tab-compare"
                      role="tab"
                      aria-selected={revisionTab === "compare"}
                      aria-controls="revision-panel"
                      className="chip-btn tab-btn"
                      onClick={() => {
                        setRevisionTab("compare");
                        setShowRevisions(true);
                      }}
                    >
                      Comparación de revisiones
                    </button>
                    <button
                      type="button"
                      id="tab-matrix"
                      role="tab"
                      aria-selected={revisionTab === "matrix"}
                      aria-controls="revision-panel"
                      className="chip-btn tab-btn"
                      onClick={() => {
                        setRevisionTab("matrix");
                        setShowRevisions(true);
                      }}
                    >
                      Triángulo de revisiones
                    </button>
                  </div>
                  <div className="revision-actions">
                    <button
                      type="button"
                      className="chip-btn"
                      aria-expanded={showRevisions}
                      onClick={() => setShowRevisions((open) => !open)}
                    >
                      {showRevisions ? "Ocultar tabla" : "Ver tabla"}
                    </button>
                  </div>
                </div>

                <div
                  id="revision-panel"
                  role="tabpanel"
                  aria-labelledby={
                    revisionTab === "compare" ? "tab-compare" : "tab-matrix"
                  }
                >
                  {revisionTab === "compare" ? (
                    <>
                      <div className="revision-subhead">
                        <span className="status">
                          {comparison.revised_count} revisados ·{" "}
                          {comparison.unpublished_count} aún no publicados al{" "}
                          {asOfDate ?? "—"}
                        </span>
                        {comparison.revised_count > 0 ? (
                          <div className="revision-actions">
                            <button
                              type="button"
                              className="chip-btn"
                              aria-pressed={sortBy === "date"}
                              onClick={() => setSortBy("date")}
                            >
                              Más recientes
                            </button>
                            <button
                              type="button"
                              className="chip-btn"
                              aria-pressed={sortBy === "delta"}
                              onClick={() => setSortBy("delta")}
                            >
                              Mayor |Δ|
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {comparison.revised_count === 0 ? (
                        <p className="sub" style={{ margin: "6px 0 0" }}>
                          No hay diferencias entre la versión conocida al{" "}
                          {asOfDate ?? "—"} y la última revisión en los{" "}
                          {comparison.overlapping_periods} períodos ya
                          publicados.
                        </p>
                      ) : showRevisions ? (
                        <>
                          <div className="table-wrap">
                            <table className="revision-table">
                              <thead>
                                <tr>
                                  <th>Período</th>
                                  <th className="num">Al {asOfDate ?? "—"}</th>
                                  <th className="num">Hoy</th>
                                  <th className="num">Δ</th>
                                  <th className="num">Δ %</th>
                                </tr>
                              </thead>
                              <tbody>
                                {displayedRevisions.map((rev) => (
                                  <tr key={rev.obs_date}>
                                    <td>{rev.obs_date}</td>
                                    <td className="num">
                                      {formatNumber(rev.as_of_value)}
                                    </td>
                                    <td className="num">
                                      {formatNumber(rev.compare_value)}
                                    </td>
                                    <td
                                      className={`num ${rev.delta >= 0 ? "pos" : "neg"}`}
                                    >
                                      {rev.delta >= 0 ? "+" : ""}
                                      {formatNumber(rev.delta)}
                                    </td>
                                    <td className="num">
                                      {rev.pct_change === null
                                        ? "—"
                                        : `${rev.pct_change >= 0 ? "+" : ""}${formatNumber(rev.pct_change)}%`}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          {comparison.revised_count >
                          displayedRevisions.length ? (
                            <p className="sub" style={{ margin: "8px 0 0" }}>
                              Mostrando {displayedRevisions.length} de{" "}
                              {comparison.revised_count} revisiones. Usa la API,
                              CLI o{" "}
                              <code className="inline-code">
                                compare_vintages
                              </code>{" "}
                              en MCP para ver el detalle completo.
                            </p>
                          ) : null}
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <div className="revision-subhead">
                        <span className="status">
                          {revisionMatrix.summary.revised_period_count} de{" "}
                          {revisionMatrix.summary.period_count} períodos
                          revisados · {revisionMatrix.summary.total_revisions}{" "}
                          revisiones · {revisionMatrix.summary.vintage_count}{" "}
                          vintages
                          {revisionMatrix.summary.max_abs_delta !== null &&
                          revisionMatrix.summary.revised_period_count > 0
                            ? ` · máx |Δ| ${formatNumber(revisionMatrix.summary.max_abs_delta)}`
                            : ""}
                        </span>
                        {revisionMatrix.periods.length > 0 ? (
                          <div className="revision-actions">
                            <button
                              type="button"
                              className="chip-btn"
                              aria-pressed={matrixSortBy === "date"}
                              onClick={() => setMatrixSortBy("date")}
                            >
                              Más recientes
                            </button>
                            <button
                              type="button"
                              className="chip-btn"
                              aria-pressed={matrixSortBy === "delta"}
                              onClick={() => setMatrixSortBy("delta")}
                            >
                              Mayor |Δ|
                            </button>
                            <button
                              type="button"
                              className="chip-btn"
                              aria-pressed={matrixSortBy === "count"}
                              onClick={() => setMatrixSortBy("count")}
                            >
                              Más revisiones
                            </button>
                            {revisionMatrix.summary.revised_period_count > 0 ? (
                              <button
                                type="button"
                                className="chip-btn"
                                aria-pressed={matrixOnlyRevised}
                                onClick={() =>
                                  setMatrixOnlyRevised((only) => !only)
                                }
                              >
                                Solo revisados
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {filteredMatrixPeriods.length === 0 ? (
                        <p className="sub" style={{ margin: "6px 0 0" }}>
                          {matrixOnlyRevised
                            ? "Ningún período ha sido revisado en el historial cargado."
                            : "No hay observaciones cargadas para construir la matriz."}
                        </p>
                      ) : showRevisions ? (
                        <>
                          <div className="table-wrap">
                            <table className="revision-table">
                              <thead>
                                <tr>
                                  <th>Período</th>
                                  <th className="num">1ª publicación</th>
                                  <th className="num">Última revisión</th>
                                  <th className="num">Δ total</th>
                                  <th className="num">% rev.</th>
                                  <th className="num">Revisiones</th>
                                </tr>
                              </thead>
                              <tbody>
                                {displayedMatrixPeriods.map((period) => {
                                  const isExpanded =
                                    expandedPeriod === period.obs_date;
                                  const hasHistory = period.vintages.length > 1;
                                  const deltaClass =
                                    period.total_delta > 0
                                      ? "pos"
                                      : period.total_delta < 0
                                        ? "neg"
                                        : "";
                                  return (
                                    <Fragment key={period.obs_date}>
                                      <tr>
                                        <td>
                                          {hasHistory ? (
                                            <button
                                              type="button"
                                              className="period-toggle"
                                              aria-expanded={isExpanded}
                                              onClick={() =>
                                                setExpandedPeriod((current) =>
                                                  current === period.obs_date
                                                    ? null
                                                    : period.obs_date,
                                                )
                                              }
                                            >
                                              <span aria-hidden="true">
                                                {isExpanded ? "▾" : "▸"}
                                              </span>{" "}
                                              {period.obs_date}
                                            </button>
                                          ) : (
                                            period.obs_date
                                          )}
                                        </td>
                                        <td className="num">
                                          <div>
                                            {formatNumber(
                                              period.first_release.value,
                                            )}
                                          </div>
                                          <div className="matrix-date">
                                            {period.first_release.published_at.slice(
                                              0,
                                              10,
                                            )}
                                          </div>
                                        </td>
                                        <td className="num">
                                          <div>
                                            {formatNumber(
                                              period.latest_release.value,
                                            )}
                                          </div>
                                          <div className="matrix-date">
                                            {period.latest_release.published_at.slice(
                                              0,
                                              10,
                                            )}
                                          </div>
                                        </td>
                                        <td className={`num ${deltaClass}`}>
                                          {period.total_delta > 0 ? "+" : ""}
                                          {formatNumber(period.total_delta)}
                                        </td>
                                        <td className="num">
                                          {period.pct_revision === null
                                            ? "—"
                                            : `${period.pct_revision > 0 ? "+" : ""}${formatNumber(period.pct_revision)}%`}
                                        </td>
                                        <td className="num">
                                          {period.revision_count}
                                        </td>
                                      </tr>
                                      {isExpanded ? (
                                        <tr className="matrix-detail-row">
                                          <td colSpan={6}>
                                            <div className="matrix-detail">
                                              <div className="matrix-detail-title">
                                                Historial de publicaciones para{" "}
                                                {period.obs_date} (
                                                {period.vintages.length}{" "}
                                                snapshots)
                                              </div>
                                              <table className="revision-table matrix-subtable">
                                                <thead>
                                                  <tr>
                                                    <th>Publicado</th>
                                                    <th className="num">
                                                      Valor
                                                    </th>
                                                    <th className="num">
                                                      Δ anterior
                                                    </th>
                                                    <th className="num">
                                                      Δ vs 1ª
                                                    </th>
                                                  </tr>
                                                </thead>
                                                <tbody>
                                                  {period.vintages.map(
                                                    (snap) => (
                                                      <tr
                                                        key={snap.published_at}
                                                      >
                                                        <td>
                                                          {snap.published_at.slice(
                                                            0,
                                                            10,
                                                          )}
                                                        </td>
                                                        <td className="num">
                                                          {formatNumber(
                                                            snap.value,
                                                          )}
                                                        </td>
                                                        <td
                                                          className={`num ${
                                                            snap.delta_from_previous ===
                                                              null ||
                                                            snap.delta_from_previous ===
                                                              0
                                                              ? ""
                                                              : snap.delta_from_previous >
                                                                  0
                                                                ? "pos"
                                                                : "neg"
                                                          }`}
                                                        >
                                                          {snap.delta_from_previous ===
                                                          null
                                                            ? "—"
                                                            : `${snap.delta_from_previous > 0 ? "+" : ""}${formatNumber(snap.delta_from_previous)}`}
                                                        </td>
                                                        <td
                                                          className={`num ${
                                                            snap.delta_from_first ===
                                                            0
                                                              ? ""
                                                              : snap.delta_from_first >
                                                                  0
                                                                ? "pos"
                                                                : "neg"
                                                          }`}
                                                        >
                                                          {snap.delta_from_first >
                                                          0
                                                            ? "+"
                                                            : ""}
                                                          {formatNumber(
                                                            snap.delta_from_first,
                                                          )}
                                                        </td>
                                                      </tr>
                                                    ),
                                                  )}
                                                </tbody>
                                              </table>
                                            </div>
                                          </td>
                                        </tr>
                                      ) : null}
                                    </Fragment>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                          <div className="matrix-footer">
                            <span className="sub">
                              Mostrando {displayedMatrixPeriods.length} de{" "}
                              {filteredMatrixPeriods.length} períodos. API:{" "}
                              <code className="inline-code">
                                /api/series/{selectedId}/revisions
                              </code>{" "}
                              · MCP:{" "}
                              <code className="inline-code">get_revisions</code>
                              .
                            </span>
                            {filteredMatrixPeriods.length > 25 ? (
                              <button
                                type="button"
                                className="chip-btn"
                                onClick={() =>
                                  setShowAllMatrixRows((all) => !all)
                                }
                              >
                                {showAllMatrixRows
                                  ? "Mostrar 25"
                                  : `Mostrar todos (${filteredMatrixPeriods.length})`}
                              </button>
                            ) : null}
                          </div>
                        </>
                      ) : null}
                    </>
                  )}
                </div>
              </div>

              <div className="query-bar">
                <div className="query-bar-head">
                  <span>Reproducir y exportar esta vista</span>
                  <div className="revision-actions">
                    <a
                      className="chip-btn"
                      href={exportCsvUrl}
                      download
                    >
                      Descargar CSV
                    </a>
                    <a
                      className="chip-btn"
                      href={exportJsonUrl}
                      download
                    >
                      Descargar JSON
                    </a>
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => copyText("link", deepLinkUrl)}
                    >
                      {copiedKey === "link" ? "Enlace copiado" : "Copiar enlace"}
                    </button>
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => copyText("curl", curlCommand)}
                    >
                      {copiedKey === "curl" ? "curl copiado" : "Copiar curl"}
                    </button>
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => copyText("cli", cliCommand)}
                    >
                      {copiedKey === "cli" ? "CLI copiado" : "Copiar CLI"}
                    </button>
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => copyText("mcp", mcpSnippet)}
                    >
                      {copiedKey === "mcp" ? "MCP copiado" : "Copiar MCP"}
                    </button>
                  </div>
                </div>
                <pre className="query-pre">{`${curlCommand}\n${cliCommand}`}</pre>
              </div>

              <p className="sub" style={{ marginTop: 12 }}>
                Los vintages históricos se reconstruyen a partir del rezago de
                publicación de cada serie. Las revisiones reales se agregan solas
                a medida que el cron guarda nuevas versiones cada día.
              </p>
            </>
          ) : (
            <p className="status">
              {loading ? "Cargando datos…" : "Esta serie todavía no tiene observaciones."}
            </p>
          )}
        </div>
      ) : null}
        </div>
      )}
    </div>
  );
}
