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

describe("isUuid", () => {
  it("lets a lookup by a mangled id be 'not found' instead of a database error", async () => {
    const { isUuid } = await import("./repos");
    expect(isUuid("6f1c2a3e-58b8-46cd-8cc3-4dc965a8a8c4")).toBe(true);
    expect(isUuid("page-does-not-exist")).toBe(false);
    expect(isUuid("")).toBe(false);
  });
});
