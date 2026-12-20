import { describe, expect, it } from "vitest";
import {
  buildComparison,
  buildFunnel,
  buildHourOfDay,
  buildInsights,
  buildLenderSegments,
  buildOpenDelay,
  buildProgress,
  buildSourceSegments,
  filterPeople,
  sydneyHour,
  toReportPeople,
  type ReportRecipient,
} from "./report";

const SENT = new Date("2026-12-18T00:35:00Z"); // 11:35am in Sydney

function r(over: Partial<ReportRecipient> & { openAfterMin?: number; clickAfterMin?: number } = {}): ReportRecipient {
  const { openAfterMin, clickAfterMin, ...rest } = over;
  return {
    email: "a@example.com",
    status: "sent",
    sourceKind: "settlements",
    fields: { lender: "CBA" },
    sentAt: SENT,
    openedAt: openAfterMin === undefined ? null : new Date(SENT.getTime() + openAfterMin * 60_000),
    clickedAt: clickAfterMin === undefined ? null : new Date(SENT.getTime() + clickAfterMin * 60_000),
    unsubscribedAt: null,
    ...rest,
  };
}

const many = (n: number, over: Parameters<typeof r>[0] = {}) => Array.from({ length: n }, () => r(over));

describe("buildProgress", () => {
  it("counts what's left and how long it takes", () => {
    const p = buildProgress({
      recipients: [...many(150), ...many(870, { status: "pending", sentAt: null }), ...many(3, { status: "sending", sentAt: null })],
      batchSize: 30,
    });
    expect(p.sent).toBe(150);
    expect(p.pending).toBe(873);
    expect(p.minutesLeft).toBe(30 * 5);
    expect(p.done).toBe(false);
  });
});

describe("buildFunnel", () => {
  it("separates opens a machine made from opens a person made", () => {
    const f = buildFunnel([
      ...many(10, { openAfterMin: 0.5 }), // automatic
      ...many(10, { openAfterMin: 0.5, clickAfterMin: 30 }), // fast, but clicked: a person
      ...many(20, { openAfterMin: 60 }),
      ...many(60),
    ]);
    expect(f.delivered).toBe(100);
    expect(f.opened).toBe(40);
    expect(f.autoOpened).toBe(10);
    expect(f.humanOpened).toBe(30);
    expect(f.clicked).toBe(10);
    expect(f.clickToOpen).toBe(25);
  });

  it("counts a click without a recorded open as an open", () => {
    expect(buildFunnel([r({ clickAfterMin: 10 })]).opened).toBe(1);
  });
});

describe("timing", () => {
  it("buckets how long people took and gives the median for people only", () => {
    const d = buildOpenDelay([...many(10, { openAfterMin: 1 }), ...many(25, { openAfterMin: 30 }), ...many(5, { openAfterMin: 600 })]);
    expect(d.buckets.map((b) => b.opens)).toEqual([10, 25, 0, 5, 0, 0]);
    expect(d.medianMinutes).toBe(30);
  });

  it("withholds the median on a small sample", () => {
    expect(buildOpenDelay(many(5, { openAfterMin: 30 })).medianMinutes).toBeNull();
  });

  it("reads hours in Sydney time", () => {
    expect(sydneyHour(SENT)).toBe(11);
    const hours = buildHourOfDay([r({ openAfterMin: 30, clickAfterMin: 90 })]);
    expect(hours[12].opens).toBe(1);
    expect(hours[13].clicks).toBe(1);
  });
});

describe("segments", () => {
  it("rates a group only once it has 20", () => {
    const rows = buildSourceSegments([...many(25, { openAfterMin: 30 }), ...many(5, { sourceKind: "contacts" })]);
    expect(rows[0]).toMatchObject({ label: "Settled clients", sent: 25, openRate: 100 });
    expect(rows[1]).toMatchObject({ label: "Your own list", sent: 5, openRate: null });
  });

  it("folds small lenders into Other", () => {
    const rs = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].flatMap((l, i) =>
      many(20 - i, { fields: { lender: l } }),
    );
    const rows = buildLenderSegments(rs);
    expect(rows).toHaveLength(8);
    expect(rows[7]).toMatchObject({ label: "Other lenders", sent: 13 + 12 + 11 });
  });
});

describe("buildComparison", () => {
  it("averages earlier campaigns big enough to count", () => {
    const funnel = buildFunnel([...many(10, { openAfterMin: 30, clickAfterMin: 40 }), ...many(90)]);
    const c = buildComparison(funnel, [
      { id: "1", name: "Rates", startedAt: null, sent: 100, opened: 40, clicked: 4, unsubscribed: 1 },
      { id: "2", name: "EOFY", startedAt: null, sent: 200, opened: 60, clicked: 2, unsubscribed: 0 },
      { id: "3", name: "Tiny", startedAt: null, sent: 10, opened: 10, clicked: 10, unsubscribed: 0 },
    ]);
    expect(c.basedOn).toBe(2);
    expect(c.rows.find((x) => x.metric === "click")).toMatchObject({ thisCampaign: 10, average: 2.5 });
    expect(c.best?.name).toBe("Rates");
  });
});

describe("buildInsights", () => {
  const base = (recipients: ReportRecipient[], over: Partial<Parameters<typeof buildInsights>[0]> = {}) => {
    const funnel = buildFunnel(recipients);
    return buildInsights({
      progress: buildProgress({ recipients, batchSize: 30 }),
      funnel,
      delay: buildOpenDelay(recipients),
      hours: buildHourOfDay(recipients),
      comparison: buildComparison(funnel, []),
      sources: buildSourceSegments(recipients),
      lenders: buildLenderSegments(recipients),
      topLink: null,
      hoursSinceLastSend: 72,
      providerNote: null,
      ...over,
    });
  };

  it("says it's still sending, and nothing else, before there's enough to judge", () => {
    const ids = base([...many(5), ...many(100, { status: "pending", sentAt: null })]).map((i) => i.id);
    expect(ids).toEqual(["sending"]);
  });

  it("flags high unsubscribes and bounces as problems", () => {
    const list = base([...many(90), ...many(10, { unsubscribedAt: SENT }), ...many(5, { status: "failed", sentAt: null })]);
    expect(list.find((i) => i.id === "unsubs")?.tone).toBe("problem");
    expect(list.find((i) => i.id === "bounces")?.tone).toBe("problem");
  });

  it("calls out automatic opens and the hour people read", () => {
    const list = base([...many(30, { openAfterMin: 0.5 }), ...many(40, { openAfterMin: 8 * 60 }), ...many(30)]);
    expect(list.find((i) => i.id === "auto-opens")?.title).toMatch(/43% of opens were probably automatic/);
    // 11:35am + 8 hours = 7:35pm Sydney
    expect(list.find((i) => i.id === "best-hour")?.title).toBe("Most active between 7pm and 9pm");
  });

  it("suggests following up the people who didn't open, once it's settled", () => {
    const list = base([...many(20, { openAfterMin: 30, clickAfterMin: 31 }), ...many(80)]);
    expect(list.find((i) => i.id === "follow-up")?.title).toBe("80 people haven't opened it");
  });
});

describe("who did what", () => {
  const people = toReportPeople(
    [
      { ...r({ email: "u@x.com", unsubscribedAt: new Date(SENT.getTime() + 3600_000), openAfterMin: 30 }), name: "Una", error: null, skipReason: null },
      { ...r({ email: "c@x.com", openAfterMin: 5, clickAfterMin: 6 }), name: "Cal", error: null, skipReason: null },
      { ...r({ email: "o@x.com", openAfterMin: 1 }), name: "Ola", error: null, skipReason: null },
      { ...r({ email: "n@x.com" }), name: "Ned", error: null, skipReason: null },
      { ...r({ email: "f@x.com", status: "failed", sentAt: null }), name: "Fay", error: "550 mailbox unavailable", skipReason: null },
    ],
    new Map([["u@x.com", { feedback: "too-many", note: null }]]),
  );
  const emails = (f: Parameters<typeof filterPeople>[1]) => filterPeople(people, f).map((p) => p.email);

  it("lists each group", () => {
    expect(emails("unsubscribed")).toEqual(["u@x.com"]);
    expect(emails("clicked")).toEqual(["c@x.com"]);
    expect(emails("opened").sort()).toEqual(["c@x.com", "o@x.com", "u@x.com"]);
    expect(emails("not-opened")).toEqual(["n@x.com"]);
    expect(emails("opened-not-clicked").sort()).toEqual(["o@x.com", "u@x.com"]);
    expect(emails("not-sent")).toEqual(["f@x.com"]);
    expect(emails("delivered")).toHaveLength(4);
  });

  it("carries why they unsubscribed, why it failed, and machine opens", () => {
    expect(people[0].note).toBe("Too many emails");
    expect(people[4].note).toBe("550 mailbox unavailable");
    expect(people[2].autoOpen).toBe(true);
    expect(people[1].autoOpen).toBe(false);
  });
});

describe("replies", () => {
  it("counts replies, treats a reply as an open, and lists who", () => {
    const rs = [
      { ...r({ repliedAt: new Date(SENT.getTime() + 3600_000), replySnippet: "Thanks!" }), name: "Rae", error: null, skipReason: null },
      { ...r(), name: "Sam", error: null, skipReason: null },
    ];
    const f = buildFunnel(rs);
    expect(f.replied).toBe(1);
    expect(f.opened).toBe(1);
    const people = toReportPeople(rs);
    expect(filterPeople(people, "replied").map((p) => p.replySnippet)).toEqual(["Thanks!"]);
    expect(filterPeople(people, "not-opened").map((p) => p.name)).toEqual(["Sam"]);
  });
});
