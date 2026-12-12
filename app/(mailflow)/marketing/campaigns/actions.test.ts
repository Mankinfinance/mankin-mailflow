import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/auth/current-broker", () => ({
  currentBroker: async () => ({ id: "na", name: "Nathan Austin" }),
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
