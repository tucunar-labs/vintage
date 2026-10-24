import { describe, expect, it } from "vitest";
import { formatDate, formatMonth } from "../src/lib/format";

describe("calendar formatting", () => {
  it("renders date-only values consistently in Chile and UTC timezones", () => {
    expect(formatDate("2026-10-24")).toBe("24 oct 2026");
  });

  it("renders UTC chart months consistently", () => {
    expect(formatMonth(new Date("2026-10-01T00:00:00Z"))).toBe("oct 2026");
  });
});
