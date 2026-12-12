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
