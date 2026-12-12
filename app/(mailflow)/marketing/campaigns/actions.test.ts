import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/auth/current-broker", () => ({
  currentBroker: async () => ({ id: "na", name: "Nathan Austin" }),
}));
let role: "admin" | "member" | null = "admin";
vi.mock("@/lib/auth/permissions", () => ({
  canAccessAdmin: async () => role === "admin",
  canUseMailflow: async () => role !== null,
  mailflowRole: async () => role,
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
