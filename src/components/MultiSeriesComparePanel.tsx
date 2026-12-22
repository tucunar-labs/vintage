"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildCompareCliCommand,
  buildCompareUrl,
  formatCompareTableRows,
  formatCompareValue,
  getDefaultCompareSeriesIds,
  toggleCompareSeriesSelection,
  validateCompareDateRange,
  validateCompareSelection,
} from "@/lib/compare-ui";
import {
  type AlignMode,
  type AlignedRow,
  type AlignedSeriesSummary,
  type BasePointInfo,
  MAX_COMPARE_SERIES,
  MIN_COMPARE_SERIES,
  type NormalizeMode,
} from "@/lib/multi-series";
import type { SeriesSummary } from "@/lib/types";

interface CompareApiResponse {
  series: SeriesSummary[];
  as_of: string | null;
  from: string | null;
  to: string | null;
  align: AlignMode;
  normalize: NormalizeMode;
  limit: number;
  base: Record<string, BasePointInfo | null>;
  count: number;
  summary: AlignedSeriesSummary;
  rows: AlignedRow[];
}

const INITIAL_TABLE_ROWS = 50;

export default function MultiSeriesComparePanel({
  series,
  preferredSeriesId = "",
  origin,
}: {
  series: SeriesSummary[];
  preferredSeriesId?: string;
  origin: string;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    getDefaultCompareSeriesIds(series, preferredSeriesId, MIN_COMPARE_SERIES),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [align, setAlign] = useState<AlignMode>("union");
  const [normalize, setNormalize] = useState<NormalizeMode>("none");
  const [asOf, setAsOf] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [data, setData] = useState<CompareApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const immediateFetchRef = useRef(false);

  const seriesById = useMemo(
    () => new Map(series.map((item) => [item.id, item])),
    [series],
  );

  // Keep selectedIds synced if catalog was initially empty when SSR ran.
  const initializedRef = useRef(selectedIds.length > 0);
  useEffect(() => {
    if (initializedRef.current || series.length === 0) return;
    initializedRef.current = true;
    setSelectedIds(
      getDefaultCompareSeriesIds(series, preferredSeriesId, MIN_COMPARE_SERIES),
    );
  }, [series, preferredSeriesId]);

  const filteredSeries = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) return series;
    return series.filter(
      (item) =>
        item.id.toLowerCase().includes(term) ||
        item.name.toLowerCase().includes(term) ||
        item.source.toLowerCase().includes(term),
    );
  }, [series, searchQuery]);

  const selectionValidation = useMemo(
    () => validateCompareSelection(selectedIds),
    [selectedIds],
  );

  const dateValidation = useMemo(
    () => validateCompareDateRange({ asOf, from, to }),
    [asOf, from, to],
  );

  const canQuery = selectionValidation.ok && dateValidation.ok;

  const queryInput = useMemo(
    () => ({
      seriesIds: selectedIds,
      align,
      normalize,
      asOf: asOf || null,
      from: from || null,
      to: to || null,
    }),
    [selectedIds, align, normalize, asOf, from, to],
  );

  const requestUrl = useMemo(() => {
    if (!canQuery) return null;
    try {
      return buildCompareUrl(queryInput);
    } catch {
      return null;
    }
  }, [canQuery, queryInput]);

  const exportCsvUrl = useMemo(() => {
    if (!canQuery) return null;
    try {
      return buildCompareUrl({ ...queryInput, format: "csv" });
    } catch {
      return null;
    }
  }, [canQuery, queryInput]);

  const exportJsonUrl = useMemo(() => {
    if (!canQuery) return null;
    try {
      return buildCompareUrl({ ...queryInput, format: "json" });
    } catch {
      return null;
    }
  }, [canQuery, queryInput]);

  const curlCommand = requestUrl ? `curl "${origin}${requestUrl}"` : "";
  const cliCommand = canQuery ? buildCompareCliCommand(queryInput) : "";

  const runFetch = useCallback((url: string, signal: AbortSignal) => {
    setLoading(true);
    setError(null);

    fetch(url, { signal })
      .then(async (response) => {
        if (response.status === 429) {
          throw new Error(
            "Se alcanzó el límite de consultas de la API. Espera un momento e inténtalo de nuevo.",
          );
        }
        if (!response.ok) {
          let detail = "";
          try {
            const payload = (await response.json()) as { error?: string };
            if (payload.error) detail = `: ${payload.error}`;
          } catch {
            // ignore non-JSON error body
          }
          throw new Error(
            `No se pudo cargar la comparación (HTTP ${response.status})${detail}.`,
          );
        }
        return (await response.json()) as CompareApiResponse;
      })
      .then((payload) => {
        setData(payload);
        setShowAllRows(false);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setData(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!requestUrl) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const delay = immediateFetchRef.current ? 0 : 180;
    immediateFetchRef.current = false;
    const timer = window.setTimeout(() => {
      runFetch(requestUrl, controller.signal);
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [requestUrl, reloadToken, runFetch]);

  const tableSeriesIds = useMemo(
    () => (data ? data.series.map((item) => item.id) : []),
    [data],
  );

  const formattedRows = useMemo(
    () =>
      data ? formatCompareTableRows(data.rows, tableSeriesIds) : [],
    [data, tableSeriesIds],
  );

  const displayedRows = useMemo(
    () =>
      showAllRows ? formattedRows : formattedRows.slice(0, INITIAL_TABLE_ROWS),
    [formattedRows, showAllRows],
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

  const hasDateFilters = Boolean(asOf || from || to);
  const atMax = selectedIds.length >= MAX_COMPARE_SERIES;

  if (series.length < MIN_COMPARE_SERIES) {
    return (
      <div className="compare-panel">
        <p className="status">
          Se necesitan al menos {MIN_COMPARE_SERIES} series disponibles en el
          catálogo para usar la comparación multi-serie.
        </p>
      </div>
    );
  }

  return (
    <div className="compare-panel">
      <div className="compare-selected-bar">
        <span className="status" aria-live="polite">
          {selectedIds.length} / {MAX_COMPARE_SERIES} seleccionadas (mín.{" "}
          {MIN_COMPARE_SERIES})
        </span>
        <div className="compare-chips">
          {selectedIds.map((id) => {
            const info = seriesById.get(id);
            return (
              <button
                key={id}
                type="button"
                className="chip-btn compare-chip"
                onClick={() =>
                  setSelectedIds((prev) =>
                    toggleCompareSeriesSelection(prev, id, MAX_COMPARE_SERIES),
                  )
                }
                aria-label={`Quitar ${info?.name ?? id} de la comparación`}
              >
                <span>{id}</span>
                <span aria-hidden="true">×</span>
              </button>
            );
          })}
          {selectedIds.length > 0 ? (
            <button
              type="button"
              className="chip-btn"
              onClick={() => setSelectedIds([])}
            >
              Limpiar selección
            </button>
          ) : null}
        </div>
      </div>

      <input
        className="search"
        type="search"
        placeholder="Filtrar series para comparar por nombre, id o fuente…"
        value={searchQuery}
        onChange={(event) => setSearchQuery(event.target.value)}
        aria-label="Filtrar series para comparar"
      />

      <div className="series-list">
        {filteredSeries.map((item) => {
          const isSelected = selectedIds.includes(item.id);
          const isDisabled = !isSelected && atMax;
          return (
            <button
              key={item.id}
              type="button"
              className="series-item"
              aria-pressed={isSelected}
              disabled={isDisabled}
              onClick={() =>
                setSelectedIds((prev) =>
                  toggleCompareSeriesSelection(prev, item.id, MAX_COMPARE_SERIES),
                )
              }
            >
              <span className="name">{item.name}</span>
              <span className="meta">
                {item.id} · {item.frequency} · {item.observations} obs ·{" "}
                {item.vintages} vintages
              </span>
            </button>
          );
        })}
        {filteredSeries.length === 0 ? (
          <p className="status">
            No se encontraron series para “{searchQuery}”.
          </p>
        ) : null}
      </div>

      <div className="compare-controls">
        <div className="compare-control-group">
          <span className="compare-control-label">Alineación</span>
          <div className="revision-actions" role="group" aria-label="Alineación">
            <button
              type="button"
              className="chip-btn"
              aria-pressed={align === "union"}
              onClick={() => setAlign("union")}
            >
              Unión
            </button>
            <button
              type="button"
              className="chip-btn"
              aria-pressed={align === "intersection"}
              onClick={() => setAlign("intersection")}
            >
              Intersección
            </button>
          </div>
        </div>

        <div className="compare-control-group">
          <span className="compare-control-label">Normalización</span>
          <div
            className="revision-actions"
            role="group"
            aria-label="Normalización"
          >
            <button
              type="button"
              className="chip-btn"
              aria-pressed={normalize === "none"}
              onClick={() => setNormalize("none")}
            >
              Original
            </button>
            <button
              type="button"
              className="chip-btn"
              aria-pressed={normalize === "index100"}
              onClick={() => setNormalize("index100")}
            >
              Índice 100
            </button>
          </div>
        </div>

        <label className="compare-date-field">
          <span className="compare-control-label">Al (as_of)</span>
          <input
            type="date"
            value={asOf}
            onChange={(event) => setAsOf(event.target.value)}
            aria-label="Fecha de conocimiento as_of"
          />
        </label>

        <label className="compare-date-field">
          <span className="compare-control-label">Desde (from)</span>
          <input
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            aria-label="Fecha inicial from"
          />
        </label>

        <label className="compare-date-field">
          <span className="compare-control-label">Hasta (to)</span>
          <input
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            aria-label="Fecha final to"
          />
        </label>

        <div className="compare-control-actions">
          {hasDateFilters ? (
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                setAsOf("");
                setFrom("");
                setTo("");
              }}
            >
              Limpiar fechas
            </button>
          ) : null}
          <button
            type="button"
            className="chip-btn"
            disabled={!canQuery || loading}
            onClick={() => {
              immediateFetchRef.current = true;
              setReloadToken((token) => token + 1);
            }}
          >
            {loading ? "Cargando…" : "Actualizar"}
          </button>
        </div>
      </div>

      {!selectionValidation.ok ? (
        <p className="status error" role="alert">
          {selectionValidation.error}
        </p>
      ) : null}

      {selectionValidation.ok && !dateValidation.ok ? (
        <p className="status error" role="alert">
          {dateValidation.error}
        </p>
      ) : null}

      {error ? (
        <div className="compare-error-row" role="alert">
          <p className="status error">{error}</p>
          <button
            type="button"
            className="chip-btn"
            onClick={() => {
              immediateFetchRef.current = true;
              setReloadToken((token) => token + 1);
            }}
          >
            Reintentar
          </button>
        </div>
      ) : null}

      {loading && !data ? (
        <p className="status" aria-live="polite">
          Cargando comparación alineada…
        </p>
      ) : null}

      {data && canQuery ? (
        <>
          <div className="cards" aria-busy={loading}>
            <div className="card">
              <span className="label">Series comparadas</span>
              <span className="value">{data.summary.series_count}</span>
              <span className="sub">
                {data.align === "union" ? "unión" : "intersección"} ·{" "}
                {data.normalize === "index100" ? "índice 100" : "valores raw"}
              </span>
            </div>
            <div className="card">
              <span className="label">Filas alineadas</span>
              <span className="value">{data.summary.row_count}</span>
              <span className="sub">
                {data.as_of ? `al ${data.as_of}` : "última revisión"}
              </span>
            </div>
            <div className="card">
              <span className="label">Períodos en común</span>
              <span className="value">{data.summary.overlap_count}</span>
              <span className="sub">con valor en todas las series</span>
            </div>
            <div className="card">
              <span className="label">Rango observado</span>
              <span className="value compare-range-value">
                {data.summary.first_obs && data.summary.last_obs
                  ? `${data.summary.first_obs} → ${data.summary.last_obs}`
                  : "—"}
              </span>
              <span className="sub">
                {data.summary.row_count === 0 ? "sin observaciones" : "fechas ISO"}
              </span>
            </div>
          </div>

          <div className="revision-box" aria-busy={loading}>
            <div className="revision-subhead" style={{ marginTop: 0 }}>
              <span className="status">
                {loading
                  ? "Actualizando tabla…"
                  : `${data.summary.row_count} períodos alineados${
                      data.normalize === "index100"
                        ? " (rebasados a 100 en el primer dato alineado no nulo)"
                        : ""
                    }`}
              </span>
            </div>

            {formattedRows.length === 0 ? (
              <p className="sub" style={{ margin: "8px 0 0" }}>
                No hay observaciones alineadas para la selección y filtros
                actuales. Prueba con alineación “Unión” o amplía el rango de
                fechas.
              </p>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="revision-table">
                    <thead>
                      <tr>
                        <th>Período</th>
                        {data.series.map((item) => {
                          const baseInfo = data.base[item.id];
                          return (
                            <th
                              key={item.id}
                              className="num"
                              title={`${item.name} (${item.unit})`}
                            >
                              <div>{item.id}</div>
                              <div className="matrix-date">
                                {data.normalize === "index100"
                                  ? baseInfo
                                    ? `base ${baseInfo.obs_date} (${formatCompareValue(baseInfo.value)})`
                                    : "sin base"
                                  : item.unit}
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {displayedRows.map((row) => (
                        <tr key={row.obsDate}>
                          <td>{row.obsDate}</td>
                          {row.cells.map((cell) => (
                            <td
                              key={cell.seriesId}
                              className={`num${cell.isNull ? " cell-null" : ""}`}
                              aria-label={cell.isNull ? "Sin dato" : undefined}
                            >
                              {cell.displayValue}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="matrix-footer">
                  <span className="sub">
                    Mostrando {displayedRows.length} de {formattedRows.length}{" "}
                    períodos. API:{" "}
                    <code className="inline-code">/api/v1/compare</code> · MCP:{" "}
                    <code className="inline-code">compare_series</code>.
                  </span>
                  {formattedRows.length > INITIAL_TABLE_ROWS ? (
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => setShowAllRows((all) => !all)}
                    >
                      {showAllRows
                        ? `Mostrar ${INITIAL_TABLE_ROWS}`
                        : `Mostrar todos (${formattedRows.length})`}
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </>
      ) : null}

      {exportCsvUrl && exportJsonUrl && requestUrl ? (
        <div className="query-bar">
          <div className="query-bar-head">
            <span>Exportar y reproducir comparación</span>
            <div className="revision-actions">
              <a className="chip-btn" href={exportCsvUrl} download>
                Descargar CSV
              </a>
              <a className="chip-btn" href={exportJsonUrl} download>
                Descargar JSON
              </a>
              <button
                type="button"
                className="chip-btn"
                onClick={() => copyText("compare-curl", curlCommand)}
              >
                {copiedKey === "compare-curl" ? "curl copiado" : "Copiar curl"}
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => copyText("compare-cli", cliCommand)}
              >
                {copiedKey === "compare-cli" ? "CLI copiado" : "Copiar CLI"}
              </button>
            </div>
          </div>
          <pre className="query-pre">{`${curlCommand}\n${cliCommand}`}</pre>
        </div>
      ) : null}
    </div>
  );
}
