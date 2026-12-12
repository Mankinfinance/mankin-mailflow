import { describe, it, expect } from "vitest";
import { insertStep, removeStep, removalTakes } from "./shape";
import { reachableNodes, validateFlow } from "./engine";
import { AUTOMATION_TEMPLATES, type AutomationFlow } from "./types";

/* send-1 → wait → opened? → (yes) exit-yes, (no) send-2 → exit-no */
function flow(): AutomationFlow {
  return {
    trigger: { kind: "tag-added", tag: "vip" },
    entryNodeId: "send-1",
    nodes: [
      { id: "send-1", kind: "send", subject: "Hi", body: "Hello", next: "wait" },
      { id: "wait", kind: "delay", days: 5, next: "opened" },
      {
        id: "opened",
        kind: "condition",
        check: "opened",
        withinDays: 5,
        nextYes: "exit-yes",
        nextNo: "send-2",
      },
      { id: "exit-yes", kind: "exit" },
      { id: "send-2", kind: "send", subject: "Again", body: "Hello again", next: "exit-no" },
      { id: "exit-no", kind: "exit" },
    ],
  };
}

const order = (f: AutomationFlow) => reachableNodes(f).map((n) => n.id);

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
}

describe("insertStep", () => {
  it("adds a wait between two steps", () => {
    const f = ok(insertStep(flow(), { afterId: "send-1" }, { kind: "delay", days: 2 }, "new")).flow;
    expect(f.nodes.find((n) => n.id === "send-1")!.next).toBe("new");
    expect(f.nodes.find((n) => n.id === "new")).toMatchObject({ kind: "delay", days: 2, next: "wait" });
    expect(validateFlow(f)).toEqual([]);
  });

  it("adds a step at the very start", () => {
    const f = ok(insertStep(flow(), { afterId: null }, { kind: "delay", days: 1 }, "new")).flow;
    expect(f.entryNodeId).toBe("new");
    expect(f.nodes.find((n) => n.id === "new")!.next).toBe("send-1");
  });

  it("adds onto one path of a condition", () => {
    const f = ok(
      insertStep(flow(), { afterId: "opened", branch: "no" }, { kind: "delay", days: 3 }, "new"),
    ).flow;
    const cond = f.nodes.find((n) => n.id === "opened")!;
    expect(cond.nextNo).toBe("new");
    expect(cond.nextYes).toBe("exit-yes");
    expect(f.nodes.find((n) => n.id === "new")!.next).toBe("send-2");
  });

  it("needs a path chosen after a condition", () => {
    const r = insertStep(flow(), { afterId: "opened" }, { kind: "delay", days: 3 }, "new");
    expect(r.ok).toBe(false);
  });

  it("won't add after an exit", () => {
    const r = insertStep(flow(), { afterId: "exit-no" }, { kind: "delay", days: 3 }, "new");
    expect(r.ok).toBe(false);
  });

  it("adds a new email that can't go live until it's written", () => {
    const f = ok(insertStep(flow(), { afterId: "wait" }, { kind: "send" }, "new")).flow;
    const added = f.nodes.find((n) => n.id === "new")!;
    expect(added).toMatchObject({ kind: "send", subject: "", next: "opened" });
    expect(added.body).toContain("{{booking_url}}");
    expect(validateFlow(f).join(" ")).toMatch(/no subject or body/);
  });

  it("adds a stop-if-they-clicked check with its own exit", () => {
    const f = ok(
      insertStep(
        flow(),
        { afterId: "send-1" },
        { kind: "condition", check: "clicked", withinDays: 4, endWhen: "yes" },
        "new",
      ),
    ).flow;
    const cond = f.nodes.find((n) => n.id === "new")!;
    expect(cond).toMatchObject({ kind: "condition", check: "clicked", withinDays: 4, nextYes: "new-end", nextNo: "wait" });
    expect(f.nodes.find((n) => n.id === "new-end")!.kind).toBe("exit");
    expect(validateFlow(f)).toEqual([]);
  });

  it("can stop the people who didn't open instead", () => {
    const f = ok(
      insertStep(
        flow(),
        { afterId: "send-1" },
        { kind: "condition", check: "opened", withinDays: 4, endWhen: "no" },
        "new",
      ),
    ).flow;
    expect(f.nodes.find((n) => n.id === "new")).toMatchObject({ nextYes: "wait", nextNo: "new-end" });
  });

  it("checks the numbers", () => {
    expect(insertStep(flow(), { afterId: "send-1" }, { kind: "delay", days: 0 }, "n").ok).toBe(false);
    expect(insertStep(flow(), { afterId: "send-1" }, { kind: "delay", days: 400 }, "n").ok).toBe(false);
    expect(
      insertStep(flow(), { afterId: "send-1" }, { kind: "condition", check: "opened", withinDays: 0, endWhen: "yes" }, "n").ok,
    ).toBe(false);
  });

  it("refuses an id already in use", () => {
    expect(insertStep(flow(), { afterId: "send-1" }, { kind: "send" }, "wait").ok).toBe(false);
  });
});

describe("removeStep", () => {
  it("joins the steps either side", () => {
    const f = ok(removeStep(flow(), "wait", {})).flow;
    expect(f.nodes.find((n) => n.id === "send-1")!.next).toBe("opened");
    expect(f.nodes.some((n) => n.id === "wait")).toBe(false);
    expect(validateFlow(f)).toEqual([]);
  });

  it("moves the start on when the first step goes", () => {
    const f = ok(removeStep(flow(), "send-1", {})).flow;
    expect(f.entryNodeId).toBe("wait");
  });

  it("rewires a condition's path", () => {
    const f = ok(removeStep(flow(), "send-2", {})).flow;
    expect(f.nodes.find((n) => n.id === "opened")!.nextNo).toBe("exit-no");
  });

  it("keeps the chosen path of a condition and drops the other", () => {
    const f = ok(removeStep(flow(), "opened", {}, "no")).flow;
    expect(order(f)).toEqual(["send-1", "wait", "send-2", "exit-no"]);
    expect(f.nodes.map((n) => n.id)).not.toContain("exit-yes");
    expect(validateFlow(f)).toEqual([]);
  });

  it("says how much the other path takes with it", () => {
    expect(removalTakes(flow(), "opened", "yes")).toBe(2); // send-2 and its exit
    expect(removalTakes(flow(), "opened", "no")).toBe(1); // exit-yes
  });

  it("needs a path chosen for a condition", () => {
    expect(removeStep(flow(), "opened", {}).ok).toBe(false);
  });

  it("won't remove a step someone is sitting on", () => {
    const r = removeStep(flow(), "wait", { wait: 3 });
    expect(r).toEqual({
      ok: false,
      error: "3 people are at this step right now. It can be removed once they've moved on.",
    });
  });

  it("won't drop a path someone is partway along", () => {
    const r = removeStep(flow(), "opened", { "send-2": 1 }, "yes");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/1 person is on the steps this would remove/);
  });

  it("people elsewhere don't block it", () => {
    expect(removeStep(flow(), "wait", { "send-2": 4 }).ok).toBe(true);
  });

  it("keeps exits, and at least one step", () => {
    expect(removeStep(flow(), "exit-no", {}).ok).toBe(false);
    const single: AutomationFlow = {
      trigger: { kind: "tag-added", tag: "x" },
      entryNodeId: "only",
      nodes: [{ id: "only", kind: "send", subject: "s", body: "b", next: null }],
    };
    expect(removeStep(single, "only", {}).ok).toBe(false);
  });

  it("undoes an insert", () => {
    const inserted = ok(insertStep(flow(), { afterId: "send-1" }, { kind: "delay", days: 2 }, "new")).flow;
    expect(ok(removeStep(inserted, "new", {})).flow).toEqual(flow());
  });
});

describe("on every built-in sequence", () => {
  it("adding then removing a step anywhere leaves a valid sequence", () => {
    for (const t of AUTOMATION_TEMPLATES) {
      const base = t.flow;
      for (const node of reachableNodes(base)) {
        if (node.kind === "exit") continue;
        const forks = node.kind === "condition" || node.kind === "split";
        for (const branch of forks ? (["yes", "no"] as const) : [undefined]) {
          const added = ok(insertStep(base, { afterId: node.id, branch }, { kind: "delay", days: 2 }, "zz")).flow;
          expect(order(added)).toContain("zz");
          expect(ok(removeStep(added, "zz", {})).flow, `${t.id}/${node.id}`).toEqual(base);
        }
      }
    }
  });
});
