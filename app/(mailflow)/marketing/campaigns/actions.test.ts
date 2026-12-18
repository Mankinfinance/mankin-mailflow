import { describe, it, expect, vi } from "vitest";

/* Signed in as Nathan unless a test switches to Michael (`me`). */
let me = "na";
vi.mock("@/lib/auth/current-broker", () => ({
  currentBroker: async () => ({ id: me, name: me === "mm" ? "Michael Mankin" : "Nathan Austin" }),
}));
let role: "admin" | "member" | null = "admin";
/* `role` is Nathan's (the signed-in broker); Michael is always an admin
   and everyone else has no access. */
const roleOf = (id: string) => (id === "na" ? role : id === "mm" ? "admin" : null);
vi.mock("@/lib/auth/permissions", () => ({
  canAccessAdmin: async (id: string) => roleOf(id) === "admin",
  canUseMailflow: async (id: string) => roleOf(id) !== null,
  mailflowRole: async (id: string) => roleOf(id),
}));
vi.mock("@/lib/audit", () => ({ auditLog: async () => {} }));
const notices: Array<{ to: string; approved?: boolean; note?: string }> = [];
vi.mock("@/lib/mailflow/approval", () => ({
  notifyApprovers: async () => {
    notices.push({ to: "admins" });
  },
  notifyRequester: async (a: { approved: boolean; note?: string }) => {
    notices.push({ to: "requester", approved: a.approved, note: a.note });
  },
}));
process.env.MOCK_OUTLOOK_SEND = "true";
const sentMail: Array<{ to: string; html: string; subject: string }> = [];
vi.mock("@/lib/clients/outlook-mime", async (orig) => ({
  ...(await orig<typeof import("@/lib/clients/outlook-mime")>()),
  sendMimeViaGraph: async (m: { to: string; html: string; subject: string }) => {
    sentMail.push(m);
  },
}));
process.env.AUTH_SECRET ??= "test-secret";
process.env.NEXT_PUBLIC_APP_URL ??= "https://app.example.com";
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: (...a: unknown[]) => unknown) => fn,
}));

const {
  duplicateCampaignAction,
  saveCampaignAction,
  deleteCampaignAction,
  unsuppressEmailAction,
  createCampaignAction,
  previewAudienceAction,
  startCampaignAction,
  approveCampaignAction,
  returnCampaignAction,
  withdrawCampaignApprovalAction,
  sendTestAction,
} = await import("./actions");
const { repos } = await import("@/lib/db/repos");

describe("duplicateCampaignAction", () => {
  it("copies the email, sender and audience into a fresh draft, and nothing that happened", async () => {
    const original = await repos().campaign.create({
      name: "October rate update",
      subject: "{{first_name}}, rates moved",
      preheader: "What it means for your loan",
      body: "Hi {{first_name}},\n\nRates moved.",
      status: "sent",
      audience: { sources: ["settlements"] },
      fromBrokerId: "mm",
      createdBy: "mm",
      subjectB: "Rates moved this month",
      abTestPercent: 20,
      trackOpens: true,
      trackClicks: false,
    });
    await repos().campaign.update(original.id, {
      startedAt: new Date(),
      scheduledFor: new Date(),
    });

    const result = await duplicateCampaignAction(original.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const copy = (await repos().campaign.get(result.id))!;

    expect(copy.id).not.toBe(original.id);
    expect(copy.name).toBe("October rate update (copy)");
    expect(copy.status).toBe("draft");
    expect(copy.subject).toBe(original.subject);
    expect(copy.preheader).toBe("What it means for your loan");
    expect(copy.body).toBe(original.body);
    expect(copy.subjectB).toBe("Rates moved this month");
    expect(copy.abTestPercent).toBe(20);
    expect(copy.trackClicks).toBe(false);
    expect(copy.fromBrokerId).toBe("mm");
    expect(copy.createdBy).toBe("na");
    expect(copy.startedAt).toBeNull();
    expect(copy.scheduledFor).toBeNull();
  });

  it("says so when the campaign is gone", async () => {
    expect(await duplicateCampaignAction("00000000-0000-0000-0000-000000000000")).toEqual({
      ok: false,
      error: "That campaign no longer exists.",
    });
  });
});

describe("someone given Mailflow on its own (Nathan, here)", () => {
  async function draftFrom(fromBrokerId: string) {
    return repos().campaign.create({
      name: "Spring update",
      subject: "Hi",
      body: "Hello",
      status: "draft",
      audience: { sources: ["settlements"] },
      fromBrokerId,
      createdBy: fromBrokerId,
    });
  }
  const input = (id: string, fromBrokerId: string) => ({
    id,
    name: "Spring update",
    subject: "Hi",
    preheader: "",
    subjectB: "",
    abTestPercent: 0,
    body: "Hello again",
    fromBrokerId,
    audience: { sources: ["settlements"] },
    trackOpens: true,
    trackClicks: true,
  });

  it("writes and saves their own campaign", async () => {
    role = "member";
    const created = await createCampaignAction("Mine");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect((await repos().campaign.get(created.id))!.fromBrokerId).toBe("na");
    expect((await saveCampaignAction(input(created.id, "na"))).ok).toBe(true);
    role = "admin";
  });

  it("can't send theirs as someone else", async () => {
    role = "member";
    const mine = await draftFrom("na");
    const r = await saveCampaignAction(input(mine.id, "mm"));
    expect(r.ok).toBe(false);
    expect((await repos().campaign.get(mine.id))!.fromBrokerId).toBe("na");
    role = "admin";
  });

  it("can't change or delete someone else's", async () => {
    role = "member";
    const michaels = await draftFrom("mm");
    expect((await saveCampaignAction(input(michaels.id, "mm"))).ok).toBe(false);
    expect((await deleteCampaignAction(michaels.id)).ok).toBe(false);
    expect(await repos().campaign.get(michaels.id)).not.toBeNull();
    role = "admin";
  });

  it("gets their own copy when they duplicate someone else's", async () => {
    role = "member";
    const michaels = await draftFrom("mm");
    const r = await duplicateCampaignAction(michaels.id);
    expect(r.ok).toBe(true);
    if (r.ok) expect((await repos().campaign.get(r.id))!.fromBrokerId).toBe("na");
    role = "admin";
  });

  it("can't take someone off the do-not-market register", async () => {
    role = "member";
    expect((await unsuppressEmailAction("someone@example.com")).ok).toBe(false);
    role = "admin";
  });

  it("an admin can still do all of it", async () => {
    role = "admin";
    const michaels = await draftFrom("mm");
    expect((await saveCampaignAction(input(michaels.id, "rl"))).ok).toBe(true);
  });

  it("nobody else gets in", async () => {
    role = null;
    expect((await createCampaignAction("Nope")).ok).toBe(false);
    role = "admin";
  });
});

describe("whose clients a campaign reaches", () => {
  const everyone = { sources: ["settlements", "deals"] };

  it("a member reaches only their own clients, whatever broker filter is sent", async () => {
    role = "admin";
    const all = await previewAudienceAction(everyone);
    const nathans = await previewAudienceAction({ ...everyone, brokerIds: ["na"] });
    role = "member";
    const asMember = await previewAudienceAction({ ...everyone, brokerIds: ["mm", "rl"] });
    role = "admin";
    expect(all.ok && nathans.ok && asMember.ok).toBe(true);
    if (!all.ok || !nathans.ok || !asMember.ok) return;
    expect(asMember.preview.count).toBe(nathans.preview.count);
    expect(all.preview.count).toBeGreaterThan(nathans.preview.count);
  });

  it("sending as someone who isn't an admin reaches only their clients, even for an admin", async () => {
    role = "admin";
    const asMichael = await previewAudienceAction(everyone, null, "mm");
    const all = await previewAudienceAction(everyone);
    role = "member";
    const nathans = await previewAudienceAction({ ...everyone, brokerIds: ["na"] });
    role = "admin";
    /* Robert isn't an admin here, so a campaign sent as him is scoped. */
    const asRobert = await previewAudienceAction(everyone, null, "rl");
    const roberts = await previewAudienceAction({ ...everyone, brokerIds: ["rl"] });
    expect(asMichael.ok && all.ok && nathans.ok && asRobert.ok && roberts.ok).toBe(true);
    if (!asMichael.ok || !all.ok || !asRobert.ok || !roberts.ok) return;
    expect(asMichael.preview.count).toBe(all.preview.count);
    expect(asRobert.preview.count).toBe(roberts.preview.count);
  });
});

describe("approval, when someone given Mailflow on its own presses Send", () => {
  async function nathansDraft() {
    return repos().campaign.create({
      name: "Spring check-in",
      subject: "{{first_name}}, a quick check-in",
      body: "Hi {{first_name}},\n\nWorth a look.",
      status: "draft",
      audience: { sources: ["settlements", "deals"] },
      fromBrokerId: "na",
      createdBy: "na",
    });
  }
  const save = (id: string) =>
    saveCampaignAction({
      id,
      name: "Spring check-in",
      subject: "Changed",
      preheader: "",
      subjectB: "",
      abTestPercent: 0,
      body: "Changed body",
      fromBrokerId: "na",
      audience: { sources: ["deals"] },
      trackOpens: true,
      trackClicks: true,
    });

  it("asks an admin instead of sending, and nothing goes", async () => {
    notices.length = 0;
    role = "member";
    const draft = await nathansDraft();
    const r = await startCampaignAction({ id: draft.id, scheduledFor: null });
    expect(r.ok && r.pendingApproval).toBe(true);
    const after = (await repos().campaign.get(draft.id))!;
    expect(after.status).toBe("draft");
    expect(after.approvalStatus).toBe("pending");
    expect(after.approvalRequestedBy).toBe("na");
    expect((await repos().campaign.stats(draft.id)).total).toBe(0);
    expect(notices).toEqual([{ to: "admins" }]);

    // Locked while waiting; withdrawing unlocks it.
    expect((await save(draft.id)).ok).toBe(false);
    expect((await startCampaignAction({ id: draft.id, scheduledFor: null })).ok).toBe(false);
    expect((await withdrawCampaignApprovalAction(draft.id)).ok).toBe(true);
    expect((await save(draft.id)).ok).toBe(true);
    role = "admin";
  });

  it("only an admin can approve or send back", async () => {
    role = "member";
    const draft = await nathansDraft();
    await startCampaignAction({ id: draft.id, scheduledFor: null });
    expect((await approveCampaignAction(draft.id)).ok).toBe(false);
    expect((await returnCampaignAction(draft.id, "No")).ok).toBe(false);
    role = "admin";
  });

  it("sent back with a note, then asked again and approved: it sends to the sender's clients", async () => {
    notices.length = 0;
    role = "member";
    const draft = await nathansDraft();
    await startCampaignAction({ id: draft.id, scheduledFor: null });

    me = "mm"; // Michael reviews; Nathan stays a member
    expect((await returnCampaignAction(draft.id, "")).ok).toBe(false);
    expect((await returnCampaignAction(draft.id, "Mention the offset account.")).ok).toBe(true);
    let row = (await repos().campaign.get(draft.id))!;
    expect(row.approvalStatus).toBe("returned");
    expect(row.approvalNote).toBe("Mention the offset account.");
    expect((await approveCampaignAction(draft.id)).ok).toBe(false);

    me = "na";
    expect((await startCampaignAction({ id: draft.id, scheduledFor: null })).ok).toBe(true);

    me = "mm";
    const approved = await approveCampaignAction(draft.id);
    expect(approved.ok).toBe(true);
    row = (await repos().campaign.get(draft.id))!;
    expect(row.approvalStatus).toBeNull();
    expect(row.approvedBy).toBe("mm");
    expect(["sending", "sent"]).toContain(row.status);

    const nathans = await previewAudienceAction({ sources: ["settlements", "deals"], brokerIds: ["na"] });
    const everyone = await previewAudienceAction({ sources: ["settlements", "deals"] });
    expect(approved.ok && nathans.ok && everyone.ok).toBe(true);
    if (approved.ok && nathans.ok && everyone.ok) {
      expect(approved.recipients).toBe(nathans.preview.count);
      expect(approved.recipients).toBeLessThan(everyone.preview.count);
    }
    expect(notices.filter((n) => n.to === "requester")).toEqual([
      { to: "requester", approved: false, note: "Mention the offset account." },
      { to: "requester", approved: true, note: undefined },
    ]);
    me = "na";
    role = "admin";
  });
});

describe("test sends", () => {
  it("go to chosen people on the team, and never anyone else", async () => {
    role = "admin";
    me = "mm";
    const c = await repos().campaign.create({
      name: "Holiday",
      subject: "Hi",
      body: "Hello",
      status: "draft",
      audience: { sources: ["deals"] },
      fromBrokerId: "mm",
      createdBy: "mm",
    });
    const mine = await sendTestAction(c.id);
    expect(mine.ok && mine.to).toBe("michael@mankinfinance.com");
    const team = await sendTestAction(c.id, ["mm", "na", "mp"]);
    expect(team.ok && team.to).toBe(
      "michael@mankinfinance.com, nathan@mankinfinance.com, maddison@mankinfinance.com",
    );
    expect((await sendTestAction(c.id, ["mm", "someone@client.com"])).ok).toBe(false);
    expect((await sendTestAction(c.id, Array.from({ length: 11 }, () => "na").map((x, i) => (i ? x : "mm")))).ok).toBe(true);
    // Each test greets the person receiving it, never the client
    // standing in for the audience, and its links are theirs.
    sentMail.length = 0;
    await repos().campaign.update(c.id, { body: "Hi {{first_name}},\n\nHello" });
    await sendTestAction(c.id, ["mp", "na"]);
    expect(sentMail.map((m) => m.to)).toEqual([
      "maddison@mankinfinance.com",
      "nathan@mankinfinance.com",
    ]);
    expect(sentMail[0].html).toContain("Hi Maddison,");
    expect(sentMail[1].html).toContain("Hi Nathan,");
    expect(sentMail[0].subject).toBe("[Test] Hi");
    // Nothing was sent to clients: still a draft with no recipients.
    expect((await repos().campaign.get(c.id))!.status).toBe("draft");
    expect((await repos().campaign.stats(c.id)).total).toBe(0);
    me = "na";
  });
});
