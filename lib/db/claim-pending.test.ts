import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { claimPendingSql } from "./repos";

describe("claimPendingSql", () => {
  it("sends no Date to the driver, which postgres-js can't serialise in raw sql", () => {
    const q = new PgDialect().sqlToQuery(
      claimPendingSql("00000000-0000-0000-0000-000000000001", 10, new Date("2026-12-18T00:00:00Z")),
    );
    expect(q.params.some((p) => p instanceof Date)).toBe(false);
    expect(q.params).toContain("2026-12-18T00:00:00.000Z");
    expect(q.sql).toContain("::timestamptz");
  });
});
