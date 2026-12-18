import { describe, expect, it, vi, beforeEach } from "vitest";

const sent: Array<{ to: string; subject: string; text: string }> = [];
vi.mock("@/lib/clients/outlook-mime", async (orig) => ({
  ...(await orig<typeof import("@/lib/clients/outlook-mime")>()),
  sendMimeViaGraph: async (m: {
    to: string;
    subject: string;
    text: string;
  }) => {
    sent.push(m);
  },
}));
vi.mock("@/lib/auth/permissions", () => ({
  canAccessAdmin: async (id: string) => id === "mm",
}));
process.env.NEXT_PUBLIC_APP_URL ??= "https://app.example.com";

const {
  campaignStalls,
  cronStall,
  sequenceStalls,
  watchAndAlert,
  findSendingStalls,
  ALERT_ACTION,
} = await import("./stall-watch");
const { repos } = await import("@/lib/db/repos");

const NOW = new Date("2026-12-18T01:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

const base = {
  id: "c1",
  name: "Holiday hours",
  status: "sending",
  startedAt: ago(60),
  scheduledFor: null,
  updatedAt: ago(60),
};

describe("campaignStalls", () => {
  it("is quiet while batches keep going out", () => {
    expect(
      campaignStalls(
        [
          {
            ...base,
            activity: {
              waiting: 800,
              lastSentAt: ago(4),
              sentSince: 180,
              failedSince: 0,
            },
          },
        ],
        NOW,
      ),
    ).toEqual([]);
  });

  it("flags emails waiting with none sent for 15 minutes", () => {
    const [s] = campaignStalls(
      [
        {
          ...base,
          activity: {
            waiting: 800,
            lastSentAt: ago(20),
            sentSince: 30,
            failedSince: 0,
          },
        },
      ],
      NOW,
    );
    expect(s.key).toBe("campaign:c1:stuck");
    expect(s.problem).toBe(
      "800 emails are waiting and none has gone out for 20 minutes.",
    );
  });

  it("flags a campaign that started and never sent anything (the batch-claim fault)", () => {
    const [s] = campaignStalls(
      [
        {
          ...base,
          startedAt: null,
          updatedAt: ago(25),
          activity: {
            waiting: 1023,
            lastSentAt: null,
            sentSince: 0,
            failedSince: 0,
          },
        },
      ],
      NOW,
    );
    expect(s.problem).toMatch(/hasn't sent a single email; 1,023 are waiting/);
  });

  it("flags a run of failures with nothing getting through", () => {
    const [s] = campaignStalls(
      [
        {
          ...base,
          activity: {
            waiting: 500,
            lastSentAt: ago(3),
            sentSince: 0,
            failedSince: 30,
          },
        },
      ],
      NOW,
    );
    expect(s.key).toBe("campaign:c1:failing");
  });

  it("leaves a scheduled campaign alone until it's due, and a finished one always", () => {
    expect(
      campaignStalls(
        [
          {
            ...base,
            status: "scheduled",
            scheduledFor: new Date(NOW.getTime() + 3600_000),
            activity: {
              waiting: 10,
              lastSentAt: null,
              sentSince: 0,
              failedSince: 0,
            },
          },
          {
            ...base,
            id: "c2",
            activity: {
              waiting: 0,
              lastSentAt: ago(300),
              sentSince: 0,
              failedSince: 0,
            },
          },
        ],
        NOW,
      ),
    ).toEqual([]);
  });
});

describe("sequenceStalls and cronStall", () => {
  it("names how many people are overdue", () => {
    const [s] = sequenceStalls(
      [
        {
          automationId: "a1",
          name: "Annual review",
          people: 3,
          oldestDue: ago(180),
        },
      ],
      NOW,
    );
    expect(s.problem).toMatch(
      /^3 people are overdue for their next step, the longest by 3 hours/,
    );
  });

  it("only flags a cron that has work and hasn't run", () => {
    const args = {
      label: "The campaign sending job",
      action: "cron.campaigns.run",
      maxMinutes: 15,
      now: NOW,
    };
    expect(cronStall({ ...args, lastRun: ago(5), hasWork: true })).toBeNull();
    expect(cronStall({ ...args, lastRun: ago(90), hasWork: false })).toBeNull();
    expect(
      cronStall({ ...args, lastRun: ago(90), hasWork: true })?.problem,
    ).toMatch(/last ran 90 minutes ago/);
    expect(
      cronStall({ ...args, lastRun: null, hasWork: true })?.problem,
    ).toMatch(/no record of it running/);
  });
});

describe("watchAndAlert", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("emails each admin once per problem, not every run", async () => {
    const stall = {
      key: `campaign:x${Math.random()}:stuck`,
      kind: "campaign" as const,
      name: "Holiday hours",
      problem: "800 emails are waiting.",
      path: "/marketing/campaigns/x",
    };
    expect(await watchAndAlert(async () => [stall], NOW)).toEqual({
      stalls: 1,
      alerted: 1,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("michael@mankinfinance.com");
    expect(sent[0].subject).toBe(
      'Mailflow: "Holiday hours" has stopped sending',
    );
    expect(sent[0].text).toContain("800 emails are waiting.");

    expect(
      await watchAndAlert(
        async () => [stall],
        new Date(NOW.getTime() + 5 * 60_000),
      ),
    ).toEqual({ stalls: 1, alerted: 0 });
    expect(sent).toHaveLength(1);
    const logged = (await repos().audit.list({ action: ALERT_ACTION })).filter(
      (r) => (r.meta as { key: string }).key === stall.key,
    );
    expect(logged).toHaveLength(1);
  });

  it("never throws, even when finding fails", async () => {
    expect(
      await watchAndAlert(async () => {
        throw new Error("db down");
      }, NOW),
    ).toEqual({ stalls: 0, alerted: 0 });
  });
});

describe("findSendingStalls", () => {
  it("finds a sending campaign whose queue hasn't moved", async () => {
    const c = await repos().campaign.create({
      name: "Stuck one",
      subject: "s",
      body: "b",
      status: "sending",
      audience: {},
      fromBrokerId: "mm",
      createdBy: "mm",
    });
    await repos().campaign.setRecipients(c.id, [
      {
        campaignId: c.id,
        email: "a@x.com",
        name: "A",
        firstName: "A",
        sourceKind: "contacts",
        sourceId: "a",
        fields: {},
      },
    ]);
    const later = new Date(Date.now() + 20 * 60_000);
    const stalls = await findSendingStalls(later);
    expect(stalls.find((s) => s.key === `campaign:${c.id}:stuck`)).toBeTruthy();
  });
});
