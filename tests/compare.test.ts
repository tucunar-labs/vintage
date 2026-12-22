import { describe, expect, it } from "vitest";
import {
  compareObservations,
  compareVintages,
  projectAsOf,
  type HistoryPoint,
} from "@/lib/compare";

const SAMPLE_ROWS: HistoryPoint[] = [
  { obs_date: "2024-01-01", value: 0.2, published_at: "2024-02-05T12:00:00.000Z" },
  { obs_date: "2024-01-01", value: 0.5, published_at: "2024-03-08T12:00:00.000Z" },
  { obs_date: "2024-02-01", value: 0.4, published_at: "2024-03-08T12:00:00.000Z" },
  { obs_date: "2024-02-01", value: 0.4, published_at: "2024-04-08T12:00:00.000Z" },
  { obs_date: "2024-03-01", value: 0.0, published_at: "2024-04-08T12:00:00.000Z" },
  { obs_date: "2024-03-01", value: 0.3, published_at: "2024-05-08T12:00:00.000Z" },
  { obs_date: "2024-04-01", value: 0.1, published_at: "2024-05-08T12:00:00.000Z" },
];

describe("projectAsOf", () => {
  it("returns the latest value published on or before a date-only as_of", () => {
    const feb = projectAsOf(SAMPLE_ROWS, "2024-02-05");
    expect(feb).toEqual([
      { obs_date: "2024-01-01", value: 0.2, published_at: "2024-02-05T12:00:00.000Z" },
    ]);

    const mar = projectAsOf(SAMPLE_ROWS, "2024-03-20");
    expect(mar.map((r) => [r.obs_date, r.value])).toEqual([
      ["2024-01-01", 0.5],
      ["2024-02-01", 0.4],
    ]);
  });

  it("returns latest revision per period when asOf is null", () => {
    const latest = projectAsOf(SAMPLE_ROWS, null);
    expect(latest.map((r) => [r.obs_date, r.value])).toEqual([
      ["2024-01-01", 0.5],
      ["2024-02-01", 0.4],
      ["2024-03-01", 0.3],
      ["2024-04-01", 0.1],
    ]);
  });

  it("handles rows given in unsorted order", () => {
    const reversed = [...SAMPLE_ROWS].reverse();
    const mar = projectAsOf(reversed, "2024-03-20");
    expect(mar.map((r) => [r.obs_date, r.value])).toEqual([
      ["2024-01-01", 0.5],
      ["2024-02-01", 0.4],
    ]);
  });

  it("compares timestamps accurately across timezone offsets", () => {
    const rows: HistoryPoint[] = [
      { obs_date: "2024-01-01", value: 1, published_at: "2024-02-05T02:00:00+03:00" }, // 2024-02-04T23:00Z
      { obs_date: "2024-01-01", value: 2, published_at: "2024-02-05T01:00:00Z" },
    ];
    expect(projectAsOf(rows, "2024-02-05T00:00:00Z")[0].value).toBe(1);
    expect(projectAsOf(rows, "2024-02-05T02:00:00Z")[0].value).toBe(2);
  });
});

describe("compareObservations", () => {
  it("reports revisions, unpublished periods, and handles zero baselines", () => {
    const asOfRows = projectAsOf(SAMPLE_ROWS, "2024-04-15");
    const latestRows = projectAsOf(SAMPLE_ROWS, null);
    const result = compareObservations(asOfRows, latestRows, {
      asOf: "2024-04-15",
      compareTo: null,
    });

    expect(result.total_periods).toBe(4);
    expect(result.overlapping_periods).toBe(3);
    expect(result.unpublished_count).toBe(1);
    expect(result.revised_count).toBe(1);
    expect(result.max_abs_delta).toBe(0.3);
    expect(result.mean_abs_delta).toBe(0.3);
    expect(result.revisions).toEqual([
      {
        obs_date: "2024-03-01",
        as_of_value: 0,
        as_of_published_at: "2024-04-08T12:00:00.000Z",
        compare_value: 0.3,
        compare_published_at: "2024-05-08T12:00:00.000Z",
        delta: 0.3,
        pct_change: null,
      },
    ]);
  });

  it("ignores floating-point noise below epsilon", () => {
    const a: HistoryPoint[] = [
      { obs_date: "2024-01-01", value: 0.1 + 0.2, published_at: "2024-02-01T00:00:00.000Z" },
    ];
    const b: HistoryPoint[] = [
      { obs_date: "2024-01-01", value: 0.3, published_at: "2024-03-01T00:00:00.000Z" },
    ];
    const result = compareObservations(a, b);
    expect(result.revised_count).toBe(0);
    expect(result.max_abs_delta).toBeNull();
    expect(result.mean_abs_delta).toBeNull();
  });
});

describe("compareVintages", () => {
  it("supports comparing two historical dates and sorts revisions newest first", () => {
    const { asKnown, reference, comparison } = compareVintages(
      SAMPLE_ROWS,
      "2024-02-20",
      "2024-05-20",
    );

    expect(asKnown).toHaveLength(1);
    expect(reference).toHaveLength(4);
    expect(comparison.unpublished_count).toBe(3);
    expect(comparison.revised_count).toBe(1);
    expect(comparison.revisions[0]).toMatchObject({
      obs_date: "2024-01-01",
      as_of_value: 0.2,
      compare_value: 0.5,
      delta: 0.3,
      pct_change: 150,
    });
  });

  it("sorts multiple revisions in descending obs_date order and computes summary stats", () => {
    const rows: HistoryPoint[] = [
      { obs_date: "2024-01-01", value: 10, published_at: "2024-02-01T00:00:00.000Z" },
      { obs_date: "2024-01-01", value: 12, published_at: "2024-03-01T00:00:00.000Z" },
      { obs_date: "2024-02-01", value: 20, published_at: "2024-02-01T00:00:00.000Z" },
      { obs_date: "2024-02-01", value: 15, published_at: "2024-03-01T00:00:00.000Z" },
    ];
    const { comparison } = compareVintages(rows, "2024-02-15");
    expect(comparison.revisions.map((r) => r.obs_date)).toEqual([
      "2024-02-01",
      "2024-01-01",
    ]);
    expect(comparison.max_abs_delta).toBe(5);
    expect(comparison.mean_abs_delta).toBe(3.5);
  });
});
