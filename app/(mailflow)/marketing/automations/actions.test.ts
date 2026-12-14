import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/auth/current-broker", () => ({
  currentBroker: async () => ({ id: "rl", name: "Robert Lombardo" }),
}));
let role: "admin" | "member" | null = "member";
vi.mock("@/lib/auth/permissions", () => ({
  canAccessAdmin: async () => role === "admin",
  canUseMailflow: async () => role !== null,
  mailflowRole: async () => role,
}));
vi.mock("@/lib/audit", () => ({ auditLog: async () => {} }));
vi.mock("@/lib/mailflow/approval", () => ({
  notifyApprovers: async () => {},
  notifyRequester: async () => {},
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: (...a: unknown[]) => unknown) => fn,
}));

const {
  createAutomationAction,
  renameAutomationAction,
  insertAutomationStepAction,
  activateAutomationAction,
  deleteAutomationAction,
  approveAutomationAction,
  returnAutomationAction,
  withdrawAutomationApprovalAction,
  pauseAutomationAction,
} = await import("./actions");
const { repos } = await import("@/lib/db/repos");

describe("sequences, for someone given Mailflow on its own (Robert, here)", () => {
  it("starts one from a template that sends as them, and can change it", async () => {
    role = "member";
    const r = await createAutomationAction("annual-review");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const id = r.id;
    expect((await repos().automation.get(id))!.fromBrokerId).toBe("rl");
    expect((await renameAutomationAction(id, "My review")).ok).toBe(true);
    expect(
      (await insertAutomationStepAction(id, { afterId: null }, { kind: "delay", days: 2 })).ok,
    ).toBe(true);
  });

  it("can't change, turn on or delete someone else's", async () => {
    role = "member";
    const michaels = await repos().automation.create({
      name: "Michael's",
      status: "draft",
      flow: {
        trigger: { kind: "tag-added", tag: "vip" },
        entryNodeId: "s",
        nodes: [{ id: "s", kind: "send", subject: "Hi", body: "Hello", next: null }],
      },
      fromBrokerId: "mm",
      createdBy: "mm",
    });
    expect((await renameAutomationAction(michaels.id, "Mine now")).ok).toBe(false);
    expect(
      (await insertAutomationStepAction(michaels.id, { afterId: null }, { kind: "delay", days: 2 })).ok,
    ).toBe(false);
    expect((await activateAutomationAction(michaels.id)).ok).toBe(false);
    expect((await deleteAutomationAction(michaels.id)).ok).toBe(false);
    const after = (await repos().automation.get(michaels.id))!;
    expect(after.name).toBe("Michael's");
    expect(after.status).toBe("draft");

    role = "admin";
    expect((await renameAutomationAction(michaels.id, "Renamed by an admin")).ok).toBe(true);
  });
});

describe("turning on a sequence needs approval for someone given Mailflow on its own", () => {
  it("asks, waits, and is turned on only by an admin", async () => {
    role = "member";
    const r = await createAutomationAction("annual-review");
    if (!r.ok) throw new Error(r.error);
    const id = r.id;

    const asked = await activateAutomationAction(id);
    expect(asked.ok).toBe(true);
    let row = (await repos().automation.get(id))!;
    expect(row.status).toBe("draft");
    expect(row.approvalStatus).toBe("pending");

    // Locked while waiting, and a member can't approve their own.
    expect((await insertAutomationStepAction(id, { afterId: null }, { kind: "delay", days: 2 })).ok).toBe(false);
    expect((await approveAutomationAction(id)).ok).toBe(false);
    expect((await withdrawAutomationApprovalAction(id)).ok).toBe(true);
    expect((await activateAutomationAction(id)).ok).toBe(true);

    role = "admin";
    expect((await returnAutomationAction(id, "Shorten the first email.")).ok).toBe(true);
    expect((await repos().automation.get(id))!.approvalNote).toBe("Shorten the first email.");

    role = "member";
    expect((await activateAutomationAction(id)).ok).toBe(true);
    role = "admin";
    expect((await approveAutomationAction(id)).ok).toBe(true);
    row = (await repos().automation.get(id))!;
    expect(row.status).toBe("live");
    expect(row.approvalStatus).toBeNull();

    // Live: a member pauses to change it, and turning it back on asks again.
    role = "member";
    expect((await insertAutomationStepAction(id, { afterId: null }, { kind: "delay", days: 2 })).ok).toBe(false);
    expect((await pauseAutomationAction(id)).ok).toBe(true);
    expect((await insertAutomationStepAction(id, { afterId: null }, { kind: "delay", days: 2 })).ok).toBe(true);
    expect((await activateAutomationAction(id)).ok).toBe(true);
    row = (await repos().automation.get(id))!;
    expect(row.status).toBe("paused");
    expect(row.approvalStatus).toBe("pending");
  });
});
