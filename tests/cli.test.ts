import { execFile } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildApiUrl,
  diffObservations,
  formatCompareSeriesCsv,
  formatCompareSeriesTable,
  formatRevisionTable,
  parseCliArgs,
  runCli,
} from "../bin/vintage.mjs";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(import.meta.dirname, "../bin/vintage.mjs");

function createBuffer() {
  let text = "";
  return {
    stream: {
      write(chunk: string) {
        text += chunk;
      },
    },
    read: () => text,
  };
}

describe("CLI argument parsing", () => {
  it("parses commands, value flags, and inline = flags", () => {
    const parsed = parseCliArgs([
      "obs",
      "imacec",
      "--as-of=2025-06-30",
      "--from",
      "2024-01-01",
      "--format",
      "csv",
      "--history",
      "--limit",
      "100",
    ]);
    expect(parsed.command).toBe("obs");
    expect(parsed.args).toEqual(["imacec"]);
    expect(parsed.options).toMatchObject({
      asOf: "2025-06-30",
      from: "2024-01-01",
      format: "csv",
      history: true,
      limit: 100,
    });
  });

  it("rejects invalid formats, limits, and unknown flags", () => {
    expect(() => parseCliArgs(["obs", "ipc", "--format", "xml"])).toThrow(/format/);
    expect(() => parseCliArgs(["obs", "ipc", "--limit", "0"])).toThrow(/limit/);
    expect(() => parseCliArgs(["obs", "ipc", "--bogus"])).toThrow(/Unknown option/);
    expect(() => parseCliArgs(["obs", "ipc", "--as-of"])).toThrow(/Missing value/);
  });

  it("parses revisions and export subcommands including table format", () => {
    const rev = parseCliArgs([
      "revisions",
      "pib",
      "--from",
      "2024-01-01",
      "--to",
      "2024-12-31",
      "--limit",
      "250",
      "--offset",
      "5",
      "--format",
      "table",
    ]);
    expect(rev.command).toBe("revisions");
    expect(rev.args).toEqual(["pib"]);
    expect(rev.options).toMatchObject({
      from: "2024-01-01",
      to: "2024-12-31",
      limit: 250,
      offset: 5,
      format: "table",
    });

    const exp = parseCliArgs([
      "export",
      "ipc",
      "--format",
      "csv",
      "--as-of",
      "2024-02-20",
      "--from",
      "2024-01-01",
      "--to",
      "2024-06-30",
      "--history",
      "--limit",
      "500",
    ]);
    expect(exp.command).toBe("export");
    expect(exp.args).toEqual(["ipc"]);
    expect(exp.options).toMatchObject({
      format: "csv",
      asOf: "2024-02-20",
      from: "2024-01-01",
      to: "2024-06-30",
      history: true,
      limit: 500,
    });
  });

  it("parses compare-series subcommand and validates align/normalize flags", () => {
    const cmp = parseCliArgs([
      "compare-series",
      "ipc",
      "imacec",
      "--as-of",
      "2024-05-01",
      "--from",
      "2024-01-01",
      "--to",
      "2024-12-31",
      "--align",
      "intersection",
      "--normalize",
      "index100",
      "--limit",
      "200",
      "--format",
      "table",
    ]);
    expect(cmp.command).toBe("compare-series");
    expect(cmp.args).toEqual(["ipc", "imacec"]);
    expect(cmp.options).toMatchObject({
      asOf: "2024-05-01",
      from: "2024-01-01",
      to: "2024-12-31",
      align: "intersection",
      normalize: "index100",
      limit: 200,
      format: "table",
    });

    expect(() =>
      parseCliArgs(["compare-series", "ipc", "imacec", "--align", "outer"]),
    ).toThrow(/align/);
    expect(() =>
      parseCliArgs(["compare-series", "ipc", "imacec", "--normalize", "zscore"]),
    ).toThrow(/normalize/);
  });

  it("parses list/series/search catalog filter flags and validates --frequency", () => {
    const parsed = parseCliArgs([
      "series",
      "--source",
      "bcch",
      "--frequency=MONTHLY",
      "--q",
      "actividad",
    ]);
    expect(parsed.command).toBe("series");
    expect(parsed.args).toEqual([]);
    expect(parsed.options).toMatchObject({
      source: "bcch",
      frequency: "monthly",
      q: "actividad",
    });

    const listParsed = parseCliArgs([
      "list",
      "--source=ine",
      "--frequency",
      "monthly",
    ]);
    expect(listParsed.command).toBe("list");
    expect(listParsed.options).toMatchObject({
      source: "ine",
      frequency: "monthly",
      q: null,
    });

    expect(() =>
      parseCliArgs(["series", "--frequency", "biweekly"]),
    ).toThrow(/frequency/);
    expect(() => parseCliArgs(["list", "--source"])).toThrow(/Missing value/);
  });
});

describe("buildApiUrl", () => {
  it("builds URLs for all REST commands", () => {
    const base = { baseUrl: "https://example.test/" };
    expect(buildApiUrl("list", [], base)).toBe("https://example.test/api/series");
    expect(buildApiUrl("series", [], base)).toBe("https://example.test/api/series");
    expect(
      buildApiUrl("series", [], {
        ...base,
        source: " bcch ",
        frequency: "MONTHLY",
        q: "actividad",
      }),
    ).toBe(
      "https://example.test/api/series?source=bcch&frequency=monthly&q=actividad",
    );
    expect(
      buildApiUrl("list", [], {
        ...base,
        source: "ine",
        frequency: "   ",
        q: " ",
      }),
    ).toBe("https://example.test/api/series?source=ine");
    expect(buildApiUrl("search", ["ipc", "mensual"], base)).toBe(
      "https://example.test/api/series?q=ipc+mensual",
    );
    expect(
      buildApiUrl("search", ["chile"], {
        ...base,
        source: "bcch",
        frequency: "quarterly",
      }),
    ).toBe(
      "https://example.test/api/series?source=bcch&frequency=quarterly&q=chile",
    );
    expect(buildApiUrl("get", ["usd_clp"], base)).toBe(
      "https://example.test/api/series/usd_clp",
    );
    expect(buildApiUrl("vintages", ["ipc"], base)).toBe(
      "https://example.test/api/series/ipc/vintages",
    );
    expect(
      buildApiUrl("obs", ["ipc"], {
        ...base,
        asOf: "2024-02-20",
        from: "2024-01-01",
        to: null,
        history: true,
        format: "csv",
        limit: 50,
        offset: 10,
      }),
    ).toBe(
      "https://example.test/api/series/ipc/observations?as_of=2024-02-20&from=2024-01-01&history=true&format=csv&limit=50&offset=10",
    );
    expect(
      buildApiUrl("revisions", ["pib"], {
        ...base,
        from: "2024-01-01",
        to: "2024-12-31",
        limit: 100,
        offset: 20,
        format: "table",
      }),
    ).toBe(
      "https://example.test/api/v1/series/pib/revisions?from=2024-01-01&to=2024-12-31&limit=100&offset=20",
    );
    expect(
      buildApiUrl("export", ["ipc"], {
        ...base,
        format: "csv",
        asOf: "2024-02-20",
        from: "2024-01-01",
        to: "2024-06-30",
        limit: 500,
        offset: 0,
      }),
    ).toBe(
      "https://example.test/api/v1/series/ipc/export?format=csv&as_of=2024-02-20&from=2024-01-01&to=2024-06-30&limit=500&offset=0",
    );
    expect(
      buildApiUrl("export", ["usd_clp"], {
        ...base,
        format: "json",
        history: true,
        limit: 1000,
      }),
    ).toBe(
      "https://example.test/api/v1/series/usd_clp/export?history=true&limit=1000",
    );
    expect(
      buildApiUrl("compare-series", ["ipc", "imacec"], {
        ...base,
        asOf: "2024-05-01",
        from: "2024-01-01",
        to: "2024-12-31",
        align: "intersection",
        normalize: "index100",
        limit: 500,
        format: "table",
      }),
    ).toBe(
      "https://example.test/api/v1/compare?series=ipc%2Cimacec&as_of=2024-05-01&from=2024-01-01&to=2024-12-31&align=intersection&normalize=index100&limit=500",
    );
    expect(
      buildApiUrl("compare-series", ["ipc,imacec,pib"], base),
    ).toBe("https://example.test/api/v1/compare?series=ipc%2Cimacec%2Cpib");
  });

  it("validates command-specific series_id and format constraints", () => {
    const base = { baseUrl: "https://example.test/" };
    expect(() => buildApiUrl("revisions", [], base)).toThrow(/series_id/);
    expect(() => buildApiUrl("export", [], base)).toThrow(/series_id/);
    expect(() => buildApiUrl("compare-series", [], base)).toThrow(
      /between 2 and 5/,
    );
    expect(() => buildApiUrl("compare-series", ["ipc"], base)).toThrow(
      /between 2 and 5/,
    );
    expect(() =>
      buildApiUrl("compare-series", ["s1", "s2", "s3", "s4", "s5", "s6"], base),
    ).toThrow(/between 2 and 5/);
    expect(() => buildApiUrl("compare-series", ["ipc", "ipc"], base)).toThrow(
      /Duplicate series id: ipc/,
    );
    expect(() =>
      buildApiUrl("compare-series", ["ipc", "imacec"], {
        ...base,
        format: "xml",
      }),
    ).toThrow(/format/);
    expect(() => buildApiUrl("obs", ["ipc"], { ...base, format: "table" })).toThrow(
      /format/,
    );
    expect(() =>
      buildApiUrl("revisions", ["pib"], { ...base, format: "csv" }),
    ).toThrow(/format/);
    expect(() =>
      buildApiUrl("export", ["ipc"], { ...base, format: "table" }),
    ).toThrow(/format/);
    expect(() =>
      buildApiUrl("series", [], { ...base, frequency: "hourly" }),
    ).toThrow(/frequency/);
  });
});

describe("formatRevisionTable", () => {
  it("renders series header, summary, and aligned period rows", () => {
    const table = formatRevisionTable({
      series: { id: "pib", unit: "CLP" },
      summary: {
        period_count: 2,
        revised_period_count: 1,
        vintage_count: 3,
        total_revisions: 1,
      },
      periods: [
        {
          obs_date: "2024-01-01",
          first_release: { published_at: "2024-05-18T00:00:00.000Z", value: 100 },
          latest_release: { published_at: "2024-08-18T00:00:00.000Z", value: 105 },
          total_delta: 5,
          pct_revision: 5,
          revision_count: 1,
          revised: true,
        },
        {
          obs_date: "2024-04-01",
          first_release: { published_at: "2024-08-18T00:00:00.000Z", value: 0 },
          latest_release: { published_at: "2024-08-18T00:00:00.000Z", value: 0 },
          total_delta: 0,
          pct_revision: null,
          revision_count: 0,
          revised: false,
        },
      ],
    });
    expect(table).toContain("Series: pib (CLP)");
    expect(table).toContain("Periods: 2 | Revised: 1 | Vintages: 3 | Total revisions: 1");
    expect(table).toContain("obs_date");
    expect(table).toContain("2024-01-01");
    expect(table).toContain("+5");
    expect(table).toContain("+5.00%");
    expect(table).toContain("2024-05-18");
    expect(table).toContain("2024-08-18");
    expect(table).toContain("—");
  });

  it("handles empty periods cleanly", () => {
    const table = formatRevisionTable({
      series: { id: "pib", unit: "CLP" },
      summary: {
        period_count: 0,
        revised_period_count: 0,
        vintage_count: 0,
        total_revisions: 0,
      },
      periods: [],
    });
    expect(table).toContain("Series: pib (CLP)");
    expect(table).toContain("No periods found.");
  });
});

describe("formatCompareSeriesTable and formatCompareSeriesCsv", () => {
  const samplePayload = {
    series: [{ id: "ipc" }, { id: "imacec" }],
    as_of: "2024-05-01",
    align: "union",
    normalize: "index100",
    summary: {
      series_count: 2,
      row_count: 3,
      first_obs: "2024-01-01",
      last_obs: "2024-03-01",
      overlap_count: 1,
    },
    rows: [
      { obs_date: "2024-01-01", values: { ipc: 100, imacec: 100 } },
      { obs_date: "2024-02-01", values: { ipc: 110, imacec: null } },
      { obs_date: "2024-03-01", values: { ipc: null, imacec: 120 } },
    ],
  };

  it("renders aligned table with headers, summary, and null placeholders", () => {
    const table = formatCompareSeriesTable(samplePayload);
    expect(table).toContain(
      "Series: ipc, imacec | Align: union | Normalize: index100 | As of: 2024-05-01",
    );
    expect(table).toContain(
      "Rows: 3 | Overlap: 1 | Range: 2024-01-01 → 2024-03-01",
    );
    expect(table).toContain("obs_date");
    expect(table).toContain("2024-02-01");
    expect(table).toContain("110");
    expect(table).toContain("120");
    expect(table).toContain("—");
  });

  it("handles empty rows in table output", () => {
    const table = formatCompareSeriesTable({
      ...samplePayload,
      rows: [],
      summary: {
        series_count: 2,
        row_count: 0,
        first_obs: null,
        last_obs: null,
        overlap_count: 0,
      },
    });
    expect(table).toContain("No rows found.");
  });

  it("renders CSV with obs_date header and blank cells for nulls", () => {
    expect(formatCompareSeriesCsv(samplePayload)).toBe(
      [
        "obs_date,ipc,imacec",
        "2024-01-01,100,100",
        "2024-02-01,110,",
        "2024-03-01,,120",
        "",
      ].join("\n"),
    );
  });
});

describe("diffObservations", () => {
  it("computes deltas, percent change, and unpublished counts", () => {
    const result = diffObservations(
      [{ obs_date: "2024-01-01", value: 0.2, published_at: "2024-02-05T00:00:00.000Z" }],
      [
        { obs_date: "2024-01-01", value: 0.5, published_at: "2024-03-08T00:00:00.000Z" },
        { obs_date: "2024-02-01", value: 0.4, published_at: "2024-03-08T00:00:00.000Z" },
      ],
      { asOf: "2024-02-20", compareTo: null },
    );
    expect(result.revised_count).toBe(1);
    expect(result.unpublished_count).toBe(1);
    expect(result.revisions[0]).toMatchObject({
      obs_date: "2024-01-01",
      delta: 0.3,
      pct_change: 150,
    });
  });
});

describe("runCli end-to-end against HTTP server", () => {
  let server: http.Server;
  let baseUrl = "";

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/api/series") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            count: 1,
            series: [{ id: "ipc", unit: "%" }],
            query: {
              source: url.searchParams.get("source"),
              frequency: url.searchParams.get("frequency"),
              q: url.searchParams.get("q"),
            },
          }),
        );
        return;
      }
      if (url.pathname === "/api/series/ipc/observations") {
        const format = url.searchParams.get("format");
        const asOf = url.searchParams.get("as_of");
        if (format === "csv") {
          res.writeHead(200, { "content-type": "text/csv" });
          res.end("obs_date,value\n2024-01-01,0.2\n");
          return;
        }
        const observations =
          asOf === "2024-02-20"
            ? [{ obs_date: "2024-01-01", value: 0.2, published_at: "2024-02-05T00:00:00.000Z" }]
            : [
                { obs_date: "2024-01-01", value: 0.5, published_at: "2024-03-08T00:00:00.000Z" },
                { obs_date: "2024-02-01", value: 0.4, published_at: "2024-03-08T00:00:00.000Z" },
              ];
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ series: { id: "ipc", unit: "%" }, observations }));
        return;
      }
      if (url.pathname === "/api/v1/series/pib/revisions") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            series: { id: "pib", unit: "miles de millones CLP" },
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
            limit: Number(url.searchParams.get("limit") ?? 5000),
            offset: Number(url.searchParams.get("offset") ?? 0),
            history_count: 2,
            vintages: ["2024-05-18T00:00:00.000Z", "2024-08-18T00:00:00.000Z"],
            periods: [
              {
                obs_date: "2024-01-01",
                first_release: {
                  published_at: "2024-05-18T00:00:00.000Z",
                  value: 100,
                },
                latest_release: {
                  published_at: "2024-08-18T00:00:00.000Z",
                  value: 105,
                },
                total_delta: 5,
                pct_revision: 5,
                revision_count: 1,
                revised: true,
              },
            ],
            summary: {
              period_count: 1,
              revised_period_count: 1,
              vintage_count: 2,
              total_revisions: 1,
              max_abs_delta: 5,
              mean_abs_delta: 5,
            },
          }),
        );
        return;
      }
      if (url.pathname === "/api/v1/series/ipc/export") {
        const format = url.searchParams.get("format") ?? "json";
        if (format === "csv") {
          res.writeHead(200, { "content-type": "text/csv; charset=utf-8" });
          res.end(
            "series_id,obs_date,value,published_at,source_url\nipc,2024-01-01,0.2,2024-02-05T00:00:00.000Z,\n",
          );
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            series: { id: "ipc", unit: "%" },
            export: {
              format: "json",
              as_of: url.searchParams.get("as_of"),
              from: url.searchParams.get("from"),
              to: url.searchParams.get("to"),
              history: url.searchParams.get("history") === "true",
              limit: Number(url.searchParams.get("limit") ?? 20000),
              offset: Number(url.searchParams.get("offset") ?? 0),
              row_count: 1,
            },
            observations: [
              {
                series_id: "ipc",
                obs_date: "2024-01-01",
                value: 0.2,
                published_at: "2024-02-05T00:00:00.000Z",
                source_url: null,
              },
            ],
          }),
        );
        return;
      }
      if (url.pathname === "/api/v1/compare") {
        const seriesParam = url.searchParams.get("series") ?? "";
        const ids = seriesParam.split(",").filter(Boolean);
        if (ids.includes("missing")) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Unknown series: missing" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            series: ids.map((id) => ({ id, unit: "index" })),
            as_of: url.searchParams.get("as_of"),
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
            align: url.searchParams.get("align") ?? "union",
            normalize: url.searchParams.get("normalize") ?? "none",
            limit: Number(url.searchParams.get("limit") ?? 1000),
            base: Object.fromEntries(
              ids.map((id) => [
                id,
                url.searchParams.get("normalize") === "index100"
                  ? { obs_date: "2024-01-01", value: 100 }
                  : null,
              ]),
            ),
            count: 2,
            summary: {
              series_count: ids.length,
              row_count: 2,
              first_obs: "2024-01-01",
              last_obs: "2024-02-01",
              overlap_count: 1,
            },
            rows: [
              {
                obs_date: "2024-01-01",
                values: Object.fromEntries(ids.map((id) => [id, 100])),
              },
              {
                obs_date: "2024-02-01",
                values: { [ids[0]]: 110, [ids[1]]: null },
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Unknown endpoint" }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (addr && typeof addr === "object") {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("executes list, csv obs, compare, and surfaces HTTP errors", async () => {
    const out1 = createBuffer();
    const err1 = createBuffer();
    const code1 = await runCli(["list", "--base-url", baseUrl], {
      stdout: out1.stream,
      stderr: err1.stream,
    });
    expect(code1).toBe(0);
    expect(JSON.parse(out1.read()).series[0].id).toBe("ipc");

    const seriesOut = createBuffer();
    const seriesErr = createBuffer();
    const seriesCode = await runCli(
      [
        "series",
        "--source",
        "bcch",
        "--frequency",
        "monthly",
        "--q",
        "actividad",
        "--base-url",
        baseUrl,
      ],
      { stdout: seriesOut.stream, stderr: seriesErr.stream },
    );
    expect(seriesCode).toBe(0);
    expect(JSON.parse(seriesOut.read()).query).toEqual({
      source: "bcch",
      frequency: "monthly",
      q: "actividad",
    });

    const badFreqOut = createBuffer();
    const badFreqErr = createBuffer();
    const badFreqCode = await runCli(
      ["series", "--frequency", "hourly", "--base-url", baseUrl],
      { stdout: badFreqOut.stream, stderr: badFreqErr.stream },
    );
    expect(badFreqCode).toBe(1);
    expect(badFreqErr.read()).toContain("frequency");

    const out2 = createBuffer();
    const err2 = createBuffer();
    const code2 = await runCli(
      ["obs", "ipc", "--format", "csv", "--base-url", baseUrl],
      { stdout: out2.stream, stderr: err2.stream },
    );
    expect(code2).toBe(0);
    expect(out2.read()).toContain("obs_date,value");

    const out3 = createBuffer();
    const err3 = createBuffer();
    const code3 = await runCli(
      ["compare", "ipc", "--as-of", "2024-02-20", "--base-url", baseUrl],
      { stdout: out3.stream, stderr: err3.stream },
    );
    expect(code3).toBe(0);
    const compared = JSON.parse(out3.read());
    expect(compared.series_id).toBe("ipc");
    expect(compared.unit).toBe("%");
    expect(compared.revised_count).toBe(1);
    expect(compared.unpublished_count).toBe(1);

    const out4 = createBuffer();
    const err4 = createBuffer();
    const code4 = await runCli(["get", "missing", "--base-url", baseUrl], {
      stdout: out4.stream,
      stderr: err4.stream,
    });
    expect(code4).toBe(1);
    expect(err4.read()).toContain("HTTP 404");
  });

  it("executes revisions (json & table) and export (csv & json) against HTTP server", async () => {
    const revJsonOut = createBuffer();
    const revJsonErr = createBuffer();
    const revJsonCode = await runCli(
      [
        "revisions",
        "pib",
        "--from",
        "2024-01-01",
        "--to",
        "2024-12-31",
        "--limit",
        "100",
        "--offset",
        "2",
        "--format",
        "json",
        "--base-url",
        baseUrl,
      ],
      { stdout: revJsonOut.stream, stderr: revJsonErr.stream },
    );
    expect(revJsonCode).toBe(0);
    const revPayload = JSON.parse(revJsonOut.read());
    expect(revPayload.series.id).toBe("pib");
    expect(revPayload.from).toBe("2024-01-01");
    expect(revPayload.to).toBe("2024-12-31");
    expect(revPayload.limit).toBe(100);
    expect(revPayload.offset).toBe(2);
    expect(revPayload.periods[0].total_delta).toBe(5);

    const revTableOut = createBuffer();
    const revTableErr = createBuffer();
    const revTableCode = await runCli(
      ["revisions", "pib", "--format", "table", "--base-url", baseUrl],
      { stdout: revTableOut.stream, stderr: revTableErr.stream },
    );
    expect(revTableCode).toBe(0);
    expect(revTableOut.read()).toContain("Series: pib (miles de millones CLP)");
    expect(revTableOut.read()).toContain("2024-01-01");
    expect(revTableOut.read()).toContain("+5.00%");

    const expCsvOut = createBuffer();
    const expCsvErr = createBuffer();
    const expCsvCode = await runCli(
      [
        "export",
        "ipc",
        "--format",
        "csv",
        "--as-of",
        "2024-02-20",
        "--base-url",
        baseUrl,
      ],
      { stdout: expCsvOut.stream, stderr: expCsvErr.stream },
    );
    expect(expCsvCode).toBe(0);
    expect(expCsvOut.read()).toContain(
      "series_id,obs_date,value,published_at,source_url",
    );
    expect(expCsvOut.read()).toContain("ipc,2024-01-01,0.2");

    const expJsonOut = createBuffer();
    const expJsonErr = createBuffer();
    const expJsonCode = await runCli(
      [
        "export",
        "ipc",
        "--format",
        "json",
        "--history",
        "--limit",
        "50",
        "--from",
        "2024-01-01",
        "--to",
        "2024-06-30",
        "--base-url",
        baseUrl,
      ],
      { stdout: expJsonOut.stream, stderr: expJsonErr.stream },
    );
    expect(expJsonCode).toBe(0);
    const expPayload = JSON.parse(expJsonOut.read());
    expect(expPayload.export).toMatchObject({
      format: "json",
      history: true,
      limit: 50,
      from: "2024-01-01",
      to: "2024-06-30",
      row_count: 1,
    });
  });

  it("executes compare-series (json, table, csv) and handles invalid/missing series", async () => {
    const jsonOut = createBuffer();
    const jsonErr = createBuffer();
    const jsonCode = await runCli(
      [
        "compare-series",
        "ipc",
        "imacec",
        "--as-of",
        "2024-05-01",
        "--from",
        "2024-01-01",
        "--to",
        "2024-12-31",
        "--align",
        "union",
        "--normalize",
        "index100",
        "--limit",
        "250",
        "--base-url",
        baseUrl,
      ],
      { stdout: jsonOut.stream, stderr: jsonErr.stream },
    );
    expect(jsonCode).toBe(0);
    const payload = JSON.parse(jsonOut.read());
    expect(payload.series.map((s: { id: string }) => s.id)).toEqual([
      "ipc",
      "imacec",
    ]);
    expect(payload.as_of).toBe("2024-05-01");
    expect(payload.from).toBe("2024-01-01");
    expect(payload.to).toBe("2024-12-31");
    expect(payload.align).toBe("union");
    expect(payload.normalize).toBe("index100");
    expect(payload.limit).toBe(250);

    const tableOut = createBuffer();
    const tableErr = createBuffer();
    const tableCode = await runCli(
      [
        "compare-series",
        "ipc,imacec",
        "--format",
        "table",
        "--base-url",
        baseUrl,
      ],
      { stdout: tableOut.stream, stderr: tableErr.stream },
    );
    expect(tableCode).toBe(0);
    expect(tableOut.read()).toContain("Series: ipc, imacec");
    expect(tableOut.read()).toContain("2024-02-01");
    expect(tableOut.read()).toContain("—");

    const csvOut = createBuffer();
    const csvErr = createBuffer();
    const csvCode = await runCli(
      [
        "compare-series",
        "ipc",
        "imacec",
        "--format",
        "csv",
        "--base-url",
        baseUrl,
      ],
      { stdout: csvOut.stream, stderr: csvErr.stream },
    );
    expect(csvCode).toBe(0);
    expect(csvOut.read()).toBe(
      "obs_date,ipc,imacec\n2024-01-01,100,100\n2024-02-01,110,\n",
    );

    const badCountOut = createBuffer();
    const badCountErr = createBuffer();
    const badCountCode = await runCli(
      ["compare-series", "ipc", "--base-url", baseUrl],
      { stdout: badCountOut.stream, stderr: badCountErr.stream },
    );
    expect(badCountCode).toBe(1);
    expect(badCountErr.read()).toContain("between 2 and 5");

    const missingOut = createBuffer();
    const missingErr = createBuffer();
    const missingCode = await runCli(
      ["compare-series", "ipc", "missing", "--base-url", baseUrl],
      { stdout: missingOut.stream, stderr: missingErr.stream },
    );
    expect(missingCode).toBe(1);
    expect(missingErr.read()).toContain("HTTP 404");
    expect(missingErr.read()).toContain("Unknown series: missing");
  });

  it("prints help text and exits 0 when invoked as a standalone binary", async () => {
    const { stdout } = await execFileAsync(process.execPath, [CLI_PATH, "--help"]);
    expect(stdout).toContain("vintage — point-in-time macroeconomic data CLI");
    expect(stdout).toContain("compare <series_id>");
    expect(stdout).toContain("compare-series <id> <id>..");
    expect(stdout).toContain("revisions <series_id>");
    expect(stdout).toContain("export <series_id>");
  });
});
