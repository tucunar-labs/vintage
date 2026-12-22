import { execFile } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildApiUrl,
  diffObservations,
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
});

describe("buildApiUrl", () => {
  it("builds URLs for all REST commands", () => {
    const base = { baseUrl: "https://example.test/" };
    expect(buildApiUrl("list", [], base)).toBe("https://example.test/api/series");
    expect(buildApiUrl("search", ["ipc", "mensual"], base)).toBe(
      "https://example.test/api/series?q=ipc+mensual",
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
        res.end(JSON.stringify({ count: 1, series: [{ id: "ipc", unit: "%" }] }));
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

  it("prints help text and exits 0 when invoked as a standalone binary", async () => {
    const { stdout } = await execFileAsync(process.execPath, [CLI_PATH, "--help"]);
    expect(stdout).toContain("vintage — point-in-time macroeconomic data CLI");
    expect(stdout).toContain("compare <series_id>");
  });
});
