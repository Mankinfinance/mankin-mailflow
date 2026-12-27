import { describe, expect, it } from "vitest";
import { emailProblem, scanHealth, type HealthRecord } from "./health";

describe("emailProblem", () => {
  it.each([
    ["elhadjasav@hotmal.com", "elhadjasav@hotmail.com"],
    ["sarah@gmial.com", "sarah@gmail.com"],
    ["sarah@gmail.con", "sarah@gmail.com"],
    ["tom@outlok.com", "tom@outlook.com"],
    ["tom@bigpond.com.u", "tom@bigpond.com.au"],
    ["tom@yaho.com", "tom@yahoo.com"],
  ])("%s is a typo of %s", (email, fixed) => {
    expect(emailProblem(email)).toMatchObject({ kind: "email-typo", suggestion: fixed });
  });

  it.each(["sarah@gmail.com", "alyssa@eurokaprojects.com.au", "jo@aon.com", "x@mankinfinance.com", "a@icloud.com", "b@me.com"])(
    "%s is fine",
    (email) => {
      expect(emailProblem(email)).toBeNull();
    },
  );

  it.each(["sarah gmail.com", "sarah@@gmail.com", "sarah@gmail", "sarah@.com", "sarah@gmail..com", "sarah@x.com."])(
    "%s can't work",
    (email) => {
      expect(emailProblem(email)?.kind).toBe("email-invalid");
    },
  );
});

describe("scanHealth", () => {
  const rec = (over: Partial<HealthRecord>): HealthRecord => ({
    source: "deals",
    id: Math.random().toString(36).slice(2),
    name: "Sarah Chen",
    email: "sarah@gmail.com",
    greeting: "Sarah",
    brokerId: "mm",
    ...over,
  });

  it("finds each kind of problem, worst first", () => {
    const report = scanHealth(
      [
        rec({}),
        rec({ name: "Kadija and B520:b559", greeting: "Kadija and B520:b559", email: "aissatoubarry2809@outlook.com" }),
        rec({ name: "Aissatou & Alpha Sow", greeting: "Aissatou and Alpha", email: "elhadjasav@hotmal.com", status: "bounced" }),
        rec({ name: "Lowe", greeting: "Lowe", email: "accounts@eurokaprojects.com.au", source: "settlements" }),
        rec({ name: "Alyssa Lowe", greeting: "Alyssa", email: "accounts@eurokaprojects.com.au" }),
      ],
      3,
    );
    expect(report.issues[0]).toMatchObject({ kind: "email-typo", suggestion: "elhadjasav@hotmail.com" });
    expect(report.issues[0].detail).toMatch(/already bounced once/);
    expect(report.counts["name-fix"]).toBe(1);
    expect(report.counts["name-check"]).toBe(1);
    expect(report.counts["shared-mailbox"]).toBe(2);
    expect(report.counts["shared-email"]).toBe(1);
    expect(report.toFix).toBe(2);
    expect(report.noEmail).toBe(3);
    expect(report.scanned).toBe(5);
  });

  it("re-checks greetings saved before the name rule improved", () => {
    const report = scanHealth([rec({ name: "Kadija and B520:b559", greeting: "Kadija and B520:b559" })]);
    expect(report.issues[0].detail).toMatch(/"Hi there,"/);
  });
});
