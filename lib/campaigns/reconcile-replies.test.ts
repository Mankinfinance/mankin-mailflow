import { describe, it, expect, vi } from "vitest";

const searchMock = vi.fn();
vi.mock("@/lib/clients/outlook-read", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/clients/outlook-read")
  >("@/lib/clients/outlook-read");
  return {
    ...actual,
    searchMessagesBySubject: (...a: unknown[]) => searchMock(...a),
  };
});

const { reconcileReplies, replySnippet, searchWords, subjectMatcher } =
  await import("./reconcile-replies");
const { repos } = await import("@/lib/db/repos");
const { OutlookReadError } = await import("@/lib/clients/outlook-read");

describe("matching a reply to a campaign", () => {
  it("knows a reply to the subject, merge fields and all", () => {
    const m = subjectMatcher([
      "{{first_name}}, is your rate still competitive?",
      "",
    ]);
    expect(m("RE: Sarah, is your rate still competitive?")).toBe(true);
    expect(m("Re: Re: Sarah and Tom, is your rate still competitive?")).toBe(
      true,
    );
    expect(m("Is your rate still competitive?")).toBe(false);
    expect(m("RE: something else entirely")).toBe(false);
    const holiday = subjectMatcher([
      "Merry Christmas, and our holiday hours from the Mankin Finance Team!",
    ]);
    expect(
      holiday(
        "RE: Merry Christmas, and our holiday hours from the Mankin Finance Team!",
      ),
    ).toBe(true);
    expect(
      holiday(
        "Re: [Test] Merry Christmas, and our holiday hours from the Mankin Finance Team!",
      ),
    ).toBe(true);
  });

  it("searches on the longest plain stretch of the subject", () => {
    expect(searchWords("{{first_name}}, is your rate still competitive?")).toBe(
      "is your rate still competitive",
    );
    expect(
      searchWords(
        "Merry Christmas, and our holiday hours from the Mankin Finance Team!",
      ),
    ).toBe("Merry Christmas and our holiday hours from the");
  });

  it("keeps what they wrote and drops the quoted email", () => {
    expect(
      replySnippet(
        "Thanks Michael, Merry Christmas to you too!\n\nSent from my iPhone\n\nOn 18 Dec, Michael wrote:\n> Hi",
      ),
    ).toBe("Thanks Michael, Merry Christmas to you too!");
    expect(
      replySnippet("Can we chat in Jan?\r\nFrom: Michael Mankin\r\nSent: ..."),
    ).toBe("Can we chat in Jan?");
  });
});

describe("reconcileReplies", () => {
  async function sentCampaign() {
    const c = await repos().campaign.create({
      name: "Holiday",
      subject: "Merry Christmas, and our holiday hours",
      body: "b",
      status: "sent",
      audience: {},
      fromBrokerId: "mm",
      createdBy: "mm",
    });
    await repos().campaign.update(c.id, {
      startedAt: new Date(Date.now() - 86_400_000),
    });
    await repos().campaign.setRecipients(c.id, [
      {
        campaignId: c.id,
        email: "susana@example.com",
        name: "Susana",
        firstName: "Susana",
        sourceKind: "settlements",
        sourceId: "1",
        fields: {},
      },
      {
        campaignId: c.id,
        email: "priya@example.com",
        name: "Priya",
        firstName: "Priya",
        sourceKind: "settlements",
        sourceId: "2",
        fields: {},
      },
    ]);
    for (const r of await repos().campaign.listRecipients(c.id, {
      limit: 10,
    })) {
      await repos().campaign.updateRecipient(r.id, {
        status: "sent",
        sentAt: new Date(Date.now() - 86_000_000),
      });
    }
    return c;
  }
  const msg = (from: string, subject: string, body: string, hoursAgo = 2) => ({
    id: `${from}${subject}`,
    from,
    subject,
    body,
    receivedAt: new Date(Date.now() - hoursAgo * 3_600_000),
  });

  it("marks people who replied, once, with their first reply", async () => {
    const c = await sentCampaign();
    searchMock.mockResolvedValue([
      msg(
        "Susana@example.com",
        "RE: Merry Christmas, and our holiday hours",
        "Merry Christmas to you too!\nOn Fri wrote:",
        3,
      ),
      msg(
        "susana@example.com",
        "RE: Merry Christmas, and our holiday hours",
        "One more thing",
        1,
      ),
      msg(
        "priya@example.com",
        "Automatic reply: Merry Christmas, and our holiday hours",
        "I'm away",
      ),
      msg(
        "stranger@example.com",
        "RE: Merry Christmas, and our holiday hours",
        "Hi",
      ),
      msg("priya@example.com", "Lunch?", "Different thread"),
    ]);
    const result = await reconcileReplies();
    expect(result.replies).toBeGreaterThanOrEqual(1);
    const s = await repos().campaign.findRecipient(c.id, "susana@example.com");
    expect(s?.replySnippet).toBe("Merry Christmas to you too!");
    expect(s?.repliedAt?.getTime()).toBeLessThan(Date.now() - 2 * 3_600_000);
    expect(
      (await repos().campaign.findRecipient(c.id, "priya@example.com"))
        ?.repliedAt,
    ).toBeNull();

    // A second pass changes nothing.
    const again = await reconcileReplies();
    expect(
      (await repos().campaign.findRecipient(c.id, "susana@example.com"))
        ?.replySnippet,
    ).toBe("Merry Christmas to you too!");
    expect(again.replies).toBe(0);
  });

  it("says when Microsoft 365 hasn't allowed reading mail", async () => {
    await sentCampaign();
    searchMock.mockRejectedValue(
      new OutlookReadError("forbidden", { status: 403 }),
    );
    expect((await reconcileReplies()).needsConsent).toBe(true);
  });
});
