import { reachableNodes } from "./engine";
import type { AutomationFlow, AutomationNode } from "./types";
import type { EditResult } from "./edit";

/**
 * Changing a sequence's shape: adding a step and taking one out.
 *
 * Only while the sequence is a draft or paused. A paused sequence holds
 * everyone where they are (the runner skips it), so nobody moves while
 * the shape changes. Even then, a step someone is sitting on can't be
 * removed: their run names that step, and taking it away would leave
 * them stranded. The caller supplies how many people are at each step.
 *
 * Pure, so every rule is tested without a database.
 */

/** Where a new step goes: after a step (on one branch of a condition or
 *  split), or at the very start when `afterId` is null. */
export interface Slot {
  afterId: string | null;
  branch?: "yes" | "no";
}

export type NewStep =
  | { kind: "send" }
  | { kind: "delay"; days: number }
  | {
      kind: "condition";
      check: "opened" | "clicked";
      withinDays: number;
      /** Which answer ends the sequence; the other carries on. */
      endWhen: "yes" | "no";
    };

/** A new email starts with a greeting and the booking button, and no
 *  subject, so it can't go live until someone writes it. */
export const NEW_EMAIL_BODY = [
  "Hi {{first_name}},",
  "",
  "",
  "",
  "[Book a time]({{booking_url}}) {button}",
].join("\n");

type Pointer = "next" | "nextYes" | "nextNo";

function branches(node: AutomationNode): boolean {
  return node.kind === "condition" || node.kind === "split";
}

/** Everything that points at `id`: steps (by field) and the start. */
function pointersTo(
  flow: AutomationFlow,
  id: string,
): { entry: boolean; refs: Array<{ index: number; field: Pointer }> } {
  const refs: Array<{ index: number; field: Pointer }> = [];
  flow.nodes.forEach((n, index) => {
    for (const field of ["next", "nextYes", "nextNo"] as const) {
      if (n[field] === id) refs.push({ index, field });
    }
  });
  return { entry: flow.entryNodeId === id, refs };
}

export function insertStep(
  flow: AutomationFlow,
  slot: Slot,
  step: NewStep,
  newId: string,
): EditResult {
  const taken = new Set(flow.nodes.map((n) => n.id));
  const endId = `${newId}-end`;
  if (taken.has(newId) || taken.has(endId)) {
    return { ok: false, error: "Try that again." };
  }

  /* What the new step continues to, and how the step before it is
     rewired to point at it. */
  let target: string | null;
  let rewire: (nodes: AutomationNode[]) => AutomationFlow;

  if (slot.afterId === null) {
    target = flow.entryNodeId;
    rewire = (nodes) => ({ ...flow, entryNodeId: newId, nodes });
  } else {
    const index = flow.nodes.findIndex((n) => n.id === slot.afterId);
    if (index < 0) return { ok: false, error: "That step is no longer in the sequence." };
    const before = flow.nodes[index];
    if (before.kind === "exit") {
      return { ok: false, error: "The sequence ends at this step. Add the new step before it." };
    }
    let field: Pointer = "next";
    if (branches(before)) {
      if (!slot.branch) return { ok: false, error: "Choose which path the step goes on." };
      field = slot.branch === "yes" ? "nextYes" : "nextNo";
    }
    target = before[field] ?? null;
    rewire = (nodes) => {
      const out = [...nodes];
      out[index] = { ...before, [field]: newId };
      return { ...flow, nodes: out };
    };
  }

  const added: AutomationNode[] = [];
  switch (step.kind) {
    case "send":
      added.push({
        id: newId,
        kind: "send",
        label: "New email",
        subject: "",
        body: NEW_EMAIL_BODY,
        next: target,
      });
      break;
    case "delay":
      if (!Number.isInteger(step.days) || step.days < 1 || step.days > 365) {
        return { ok: false, error: "A wait is 1 to 365 days." };
      }
      added.push({ id: newId, kind: "delay", days: step.days, next: target });
      break;
    case "condition": {
      if (
        !Number.isInteger(step.withinDays) ||
        step.withinDays < 1 ||
        step.withinDays > 60
      ) {
        return { ok: false, error: "Give it 1 to 60 days to answer." };
      }
      if (step.check !== "opened" && step.check !== "clicked") {
        return { ok: false, error: "Choose opened or clicked." };
      }
      const verb = step.check === "opened" ? "Opened" : "Clicked";
      added.push(
        {
          id: newId,
          kind: "condition",
          label: `${verb} within ${step.withinDays} day${step.withinDays === 1 ? "" : "s"}?`,
          check: step.check,
          withinDays: step.withinDays,
          nextYes: step.endWhen === "yes" ? endId : target,
          nextNo: step.endWhen === "no" ? endId : target,
        },
        {
          id: endId,
          kind: "exit",
          note:
            step.endWhen === "yes"
              ? `${verb} - no need to follow up.`
              : `Didn't ${step.check === "opened" ? "open" : "click"} - stop here.`,
        },
      );
      break;
    }
    default:
      return { ok: false, error: "That kind of step can't be added here." };
  }

  const flowWith = rewire([...flow.nodes, ...added]);
  return { ok: true, flow: flowWith };
}

/**
 * Take a step out, joining the steps either side. `keep` is required for
 * a condition or split: which path carries on in its place. `activeAt`
 * is how many people are sitting at each step.
 */
export function removeStep(
  flow: AutomationFlow,
  nodeId: string,
  activeAt: Record<string, number>,
  keep?: "yes" | "no",
): EditResult {
  const index = flow.nodes.findIndex((n) => n.id === nodeId);
  if (index < 0) return { ok: false, error: "That step is no longer in the sequence." };
  const node = flow.nodes[index];

  if (node.kind === "exit") {
    return { ok: false, error: "This is where the sequence ends, so it stays." };
  }

  let replacement: string | null;
  if (branches(node)) {
    if (!keep) return { ok: false, error: "Choose which path to keep." };
    replacement = (keep === "yes" ? node.nextYes : node.nextNo) ?? null;
  } else {
    replacement = node.next ?? null;
  }

  const { entry, refs } = pointersTo(flow, nodeId);
  if (entry && !replacement) {
    return { ok: false, error: "A sequence needs at least one step." };
  }

  const nodes = flow.nodes.map((n) => ({ ...n }));
  for (const { index: i, field } of refs) nodes[i][field] = replacement;
  const rewired: AutomationFlow = {
    ...flow,
    entryNodeId: entry ? replacement! : flow.entryNodeId,
    nodes: nodes.filter((n) => n.id !== nodeId),
  };

  /* Removing a branch drops the path not kept, and anything only it led
     to. Steps that were already unconnected before stay as they were. */
  const reachableBefore = new Set(reachableNodes(flow).map((n) => n.id));
  const reachableAfter = new Set(reachableNodes(rewired).map((n) => n.id));
  const dropped = rewired.nodes.filter(
    (n) => reachableBefore.has(n.id) && !reachableAfter.has(n.id),
  );
  const gone = [node, ...dropped];

  const waiting = gone.reduce((sum, n) => sum + (activeAt[n.id] ?? 0), 0);
  if (waiting > 0) {
    const where = gone.length === 1 ? "at this step" : "on the steps this would remove";
    return {
      ok: false,
      error: `${waiting} ${waiting === 1 ? "person is" : "people are"} ${where} right now. It can be removed once they've moved on.`,
    };
  }

  const droppedIds = new Set(dropped.map((n) => n.id));
  return {
    ok: true,
    flow: { ...rewired, nodes: rewired.nodes.filter((n) => !droppedIds.has(n.id)) },
  };
}

/** How many steps removing this one takes with it (the path not kept). */
export function removalTakes(
  flow: AutomationFlow,
  nodeId: string,
  keep: "yes" | "no",
): number {
  const result = removeStep(flow, nodeId, {}, keep);
  if (!result.ok) return 0;
  return flow.nodes.length - result.flow.nodes.length - 1;
}
