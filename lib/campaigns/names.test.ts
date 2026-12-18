import { describe, expect, it } from "vitest";
import { dealGreetingName, greetingName, NO_NAME, tidyCase } from "./names";

describe("greetingName", () => {
  it.each([
    ["Sarah Chen", "Sarah"],
    ["Chen, Sarah", "Sarah"],
    ["Reilly, Sarah & Tom", "Sarah and Tom"],
    ["Sarah & Tom Reilly", "Sarah and Tom"],
    ["Sarah Chen and Tom Reilly", "Sarah and Tom"],
    ["Sarah + Tom", "Sarah and Tom"],
    ["Sarah / Tom", "Sarah and Tom"],
    ["Ann, Bob and Cara Lee", "Ann, Bob and Cara"],
    ["SARAH CHEN", "Sarah"],
    ["sarah chen", "Sarah"],
    ["o'brien", "O'Brien"],
    ["mary-jane smith", "Mary-Jane"],
    ["DeAnn Smith", "DeAnn"],
    ["Mr John Smith", "John"],
    ["Dr. Priya Kumar", "Priya"],
    ["  Sarah  ", "Sarah"],
    ["JOSÉ GARCÍA", "José"],
    ["Zoë Lee", "Zoë"],
  ])("%s -> %s", (raw, expected) => {
    expect(greetingName(raw)).toBe(expected);
  });

  it.each([
    [""],
    [null],
    [undefined],
    ["   "],
    ["sarah@example.com"],
    ["Lowe Family Trust"],
    ["Euroka Projects Pty Ltd"],
    ["Smith Superannuation Fund"],
    ["-"],
    ["N/A"],
    ["123"],
    ["Mr"],
  ])("%s -> there", (raw) => {
    expect(greetingName(raw)).toBe(NO_NAME);
  });
});

describe("tidyCase", () => {
  it("leaves mixed case alone", () => {
    expect(tidyCase("McKenzie")).toBe("McKenzie");
  });
  it("tidies shouting", () => {
    expect(tidyCase("MCKENZIE")).toBe("Mckenzie");
  });
});

describe("dealGreetingName", () => {
  it("greets every applicant", () => {
    expect(
      dealGreetingName({
        name: "Reilly",
        applicants: [{ name: "SARAH REILLY" }, { name: "Tom Reilly" }],
      }),
    ).toBe("Sarah and Tom");
  });
  it("falls back to the deal's name", () => {
    expect(dealGreetingName({ name: "Chen, Sarah", applicants: [] })).toBe("Sarah");
    expect(dealGreetingName({ name: "", applicants: [{ name: "" }] })).toBe(NO_NAME);
  });
});
