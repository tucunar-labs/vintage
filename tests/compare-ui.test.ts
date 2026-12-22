import { describe, expect, it } from "vitest";
import {
  buildCompareCliCommand,
  buildCompareUrl,
  formatCompareTableRows,
  formatCompareValue,
  getDefaultCompareSeriesIds,
  isValidDateString,
  NULL_PLACEHOLDER,
  toggleCompareSeriesSelection,
  validateCompareDateRange,
  validateCompareSelection,
} from "@/lib/compare-ui";
import { MAX_COMPARE_SERIES, MIN_COMPARE_SERIES } from "@/lib/multi-series";

describe("validateCompareSelection", () => {
  it("accepts 2 to 5 unique trimmed series ids", () => {
    expect(validateCompareSelection(["ipc", "imacec"])).toEqual({
      ok: true,
      ids: ["ipc", "imacec"],
    });
    expect(
      validateCompareSelection([" ipc ", "imacec", "pib", "tpm", "uf"]),
    ).toEqual({
      ok: true,
      ids: ["ipc", "imacec", "pib", "tpm", "uf"],
    });
    expect(MIN_COMPARE_SERIES).toBe(2);
    expect(MAX_COMPARE_SERIES).toBe(5);
  });

  it("rejects empty, single, too many, blank, and duplicate selections", () => {
    const empty = validateCompareSelection([]);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("too_few");

    const one = validateCompareSelection(["ipc"]);
    expect(one.ok).toBe(false);
    if (!one.ok) expect(one.code).toBe("too_few");

    const six = validateCompareSelection(["s1", "s2", "s3", "s4", "s5", "s6"]);
    expect(six.ok).toBe(false);
    if (!six.ok) expect(six.code).toBe("too_many");

    const blank = validateCompareSelection(["ipc", "   "]);
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.code).toBe("empty_id");

    const dup = validateCompareSelection(["ipc", "imacec", "ipc"]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.code).toBe("duplicate");
      expect(dup.error).toContain("ipc");
    }

    const trimmedDup = validateCompareSelection(["ipc", " ipc "]);
    expect(trimmedDup.ok).toBe(false);
    if (!trimmedDup.ok) expect(trimmedDup.code).toBe("duplicate");
  });
});

describe("toggleCompareSeriesSelection", () => {
  it("adds, removes, trims, and enforces max selection bound", () => {
    expect(toggleCompareSeriesSelection([], " ipc ")).toEqual(["ipc"]);
    expect(toggleCompareSeriesSelection(["ipc", "imacec"], "ipc")).toEqual([
      "imacec",
    ]);
    expect(toggleCompareSeriesSelection(["ipc"], "   ")).toEqual(["ipc"]);

    const full = ["s1", "s2", "s3", "s4", "s5"];
    expect(toggleCompareSeriesSelection(full, "s6")).toEqual(full);
    expect(toggleCompareSeriesSelection(full, "s3")).toEqual([
      "s1",
      "s2",
      "s4",
      "s5",
    ]);
  });
});

describe("getDefaultCompareSeriesIds", () => {
  it("prefers the requested series and series with observations", () => {
    const catalog = [
      { id: "empty_a", observations: 0 },
      { id: "ipc", observations: 120 },
      { id: "imacec", observations: 90 },
      { id: "pib", observations: 40 },
    ];
    expect(getDefaultCompareSeriesIds(catalog, "pib")).toEqual(["pib", "ipc"]);
    expect(getDefaultCompareSeriesIds(catalog, "unknown")).toEqual([
      "ipc",
      "imacec",
    ]);
  });

  it("handles empty, single-series, and zero-observation catalogs", () => {
    expect(getDefaultCompareSeriesIds([])).toEqual([]);
    expect(
      getDefaultCompareSeriesIds([{ id: "only", observations: 10 }]),
    ).toEqual(["only"]);
    expect(
      getDefaultCompareSeriesIds([
        { id: "a", observations: 0 },
        { id: "b", observations: 0 },
      ]),
    ).toEqual(["a", "b"]);
  });

  it("clamps requested count to MAX_COMPARE_SERIES", () => {
    const catalog = ["s1", "s2", "s3", "s4", "s5", "s6"].map((id) => ({
      id,
      observations: 1,
    }));
    expect(getDefaultCompareSeriesIds(catalog, "", 10)).toEqual([
      "s1",
      "s2",
      "s3",
      "s4",
      "s5",
    ]);
  });
});

describe("isValidDateString & validateCompareDateRange", () => {
  it("validates real calendar YYYY-MM-DD strings", () => {
    expect(isValidDateString("2024-02-29")).toBe(true);
    expect(isValidDateString("2024-02-30")).toBe(false);
    expect(isValidDateString("2024/01/01")).toBe(false);
    expect(isValidDateString("2024-1-1")).toBe(false);
  });

  it("validates optional range ordering and formats", () => {
    expect(validateCompareDateRange({})).toEqual({ ok: true });
    expect(
      validateCompareDateRange({
        asOf: "2024-06-30",
        from: "2024-01-01",
        to: "2024-01-01",
      }),
    ).toEqual({ ok: true });
    expect(
      validateCompareDateRange({ from: "2024-05-01", to: "2024-04-01" }).ok,
    ).toBe(false);
    expect(validateCompareDateRange({ asOf: "invalid" }).ok).toBe(false);
    expect(validateCompareDateRange({ from: "2024-13-01" }).ok).toBe(false);
    expect(validateCompareDateRange({ to: "2024-02-30" }).ok).toBe(false);
  });
});

describe("buildCompareUrl", () => {
  it("builds default compare URL without format param", () => {
    const url = buildCompareUrl({ seriesIds: ["ipc", "imacec"] });
    expect(url).toBe(
      "/api/v1/compare?series=ipc%2Cimacec&align=union&normalize=none",
    );
    const parsed = new URL(url, "https://vintage.test");
    expect(parsed.pathname).toBe("/api/v1/compare");
    expect(parsed.searchParams.get("series")).toBe("ipc,imacec");
    expect(parsed.searchParams.get("align")).toBe("union");
    expect(parsed.searchParams.get("normalize")).toBe("none");
    expect(parsed.searchParams.has("format")).toBe(false);
  });

  it("includes optional params and format=csv|json export flags", () => {
    const csvUrl = buildCompareUrl({
      seriesIds: [" ipc ", "imacec", "pib"],
      align: "intersection",
      normalize: "index100",
      asOf: " 2024-06-30 ",
      from: "2024-01-01",
      to: "2024-12-31",
      limit: 500,
      format: "csv",
    });
    const parsedCsv = new URL(csvUrl, "https://vintage.test");
    expect(parsedCsv.searchParams.get("series")).toBe("ipc,imacec,pib");
    expect(parsedCsv.searchParams.get("align")).toBe("intersection");
    expect(parsedCsv.searchParams.get("normalize")).toBe("index100");
    expect(parsedCsv.searchParams.get("as_of")).toBe("2024-06-30");
    expect(parsedCsv.searchParams.get("from")).toBe("2024-01-01");
    expect(parsedCsv.searchParams.get("to")).toBe("2024-12-31");
    expect(parsedCsv.searchParams.get("limit")).toBe("500");
    expect(parsedCsv.searchParams.get("format")).toBe("csv");

    const jsonUrl = buildCompareUrl({
      seriesIds: ["ipc", "imacec"],
      format: "json",
    });
    expect(new URL(jsonUrl, "https://vintage.test").searchParams.get("format")).toBe(
      "json",
    );
  });

  it("throws on invalid selection, dates, or limit", () => {
    expect(() => buildCompareUrl({ seriesIds: ["ipc"] })).toThrow();
    expect(() =>
      buildCompareUrl({ seriesIds: ["a", "b", "c", "d", "e", "f"] }),
    ).toThrow();
    expect(() => buildCompareUrl({ seriesIds: ["ipc", "ipc"] })).toThrow();
    expect(() =>
      buildCompareUrl({
        seriesIds: ["ipc", "imacec"],
        from: "2025-01-01",
        to: "2024-01-01",
      }),
    ).toThrow();
    expect(() =>
      buildCompareUrl({ seriesIds: ["ipc", "imacec"], limit: 0 }),
    ).toThrow();
  });
});

describe("formatCompareValue & formatCompareTableRows", () => {
  it("formats numbers and renders placeholder for null, undefined, and non-finite values", () => {
    expect(formatCompareValue(null)).toBe(NULL_PLACEHOLDER);
    expect(formatCompareValue(undefined)).toBe(NULL_PLACEHOLDER);
    expect(formatCompareValue(Number.NaN)).toBe(NULL_PLACEHOLDER);
    expect(formatCompareValue(Number.POSITIVE_INFINITY)).toBe(NULL_PLACEHOLDER);
    expect(formatCompareValue(-0)).toBe("0");
    expect(formatCompareValue(100)).toBe("100");
    expect(formatCompareValue(133.333333, { locale: "en-US" })).toBe("133.33");
    expect(formatCompareValue(1234.5, { locale: "es-CL" })).toBe("1.234,5");
  });

  it("formats aligned rows in column order and handles missing keys and empty arrays", () => {
    expect(formatCompareTableRows([], ["ipc", "imacec"])).toEqual([]);

    const rows = formatCompareTableRows(
      [
        { obs_date: "2024-01-01", values: { ipc: 100, imacec: null } },
        { obs_date: "2024-02-01", values: { ipc: -0 } },
        { obs_date: "2024-03-01", values: { ipc: Number.NaN, imacec: 120.5 } },
      ],
      ["ipc", "imacec"],
      { locale: "en-US" },
    );

    expect(rows).toEqual([
      {
        obsDate: "2024-01-01",
        cells: [
          { seriesId: "ipc", rawValue: 100, displayValue: "100", isNull: false },
          {
            seriesId: "imacec",
            rawValue: null,
            displayValue: NULL_PLACEHOLDER,
            isNull: true,
          },
        ],
      },
      {
        obsDate: "2024-02-01",
        cells: [
          { seriesId: "ipc", rawValue: 0, displayValue: "0", isNull: false },
          {
            seriesId: "imacec",
            rawValue: null,
            displayValue: NULL_PLACEHOLDER,
            isNull: true,
          },
        ],
      },
      {
        obsDate: "2024-03-01",
        cells: [
          {
            seriesId: "ipc",
            rawValue: null,
            displayValue: NULL_PLACEHOLDER,
            isNull: true,
          },
          {
            seriesId: "imacec",
            rawValue: 120.5,
            displayValue: "120.5",
            isNull: false,
          },
        ],
      },
    ]);
  });
});

describe("buildCompareCliCommand", () => {
  it("builds CLI command omitting default flags and returns empty string for invalid input", () => {
    expect(buildCompareCliCommand({ seriesIds: ["ipc"] })).toBe("");
    expect(
      buildCompareCliCommand({
        seriesIds: ["ipc", "imacec"],
        align: "union",
        normalize: "none",
      }),
    ).toBe("npx vintage compare-series ipc imacec --format table");
    expect(
      buildCompareCliCommand({
        seriesIds: ["ipc", "imacec"],
        align: "intersection",
        normalize: "index100",
        asOf: "2024-06-30",
        from: "2024-01-01",
        to: "2024-12-31",
      }),
    ).toBe(
      "npx vintage compare-series ipc imacec --align intersection --normalize index100 --as-of 2024-06-30 --from 2024-01-01 --to 2024-12-31 --format table",
    );
  });
});
