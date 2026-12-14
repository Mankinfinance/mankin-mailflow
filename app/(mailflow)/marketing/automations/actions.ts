"use server";

import { revalidatePath } from "next/cache";
import { repos } from "@/lib/db/repos";
import { OWN_NAME_ONLY, mayActAs, requireMailflow, requireMailflowAdmin } from "@/lib/auth/mailflow-access";
import { notifyApprovers, notifyRequester } from "@/lib/mailflow/approval";
import { auditLog } from "@/lib/audit";
import {
  AUTOMATION_TEMPLATES,
  AutomationFlowSchema,
  GoalSchema,
  emptyFlow,
  type Goal,
} from "@/lib/automations/types";
import { STAGES } from "@/lib/clients/salestrekker/types";
import { currentSettings } from "@/lib/mailflow/current-settings";
import { validateFlow } from "@/lib/automations/engine";
import { applyStepEdit, type StepPatch } from "@/lib/automations/edit";
import { insertStep, removeStep } from "@/lib/automations/shape";
import { randomUUID } from "node:crypto";
import { z } from "zod";

/**
 * Server actions for the automations surface. Admin-gated like the rest
 * of Mailflow: a live sequence mails people for months without anyone
 * pressing send, which is more consequence than a single campaign, not
 * less.
 */

type Result<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : T))
  | { ok: false; error: string };

export async function createAutomationAction(
  templateId: string | null,
): Promise<Result<{ id: string }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const template = templateId
    ? AUTOMATION_TEMPLATES.find((t) => t.id === templateId)
    : null;
  if (templateId && !template) {
    return { ok: false, error: "That template no longer exists." };
  }

  const automation = await repos().automation.create({
    name: template?.name ?? "New sequence",
    status: "draft",
    flow: template?.flow ?? emptyFlow(),
    fromBrokerId: auth.brokerId,
    createdBy: auth.brokerId,
  });

  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.create",
    meta: { automationId: automation.id, template: templateId },
  });
  revalidatePath("/marketing/automations");
  return { ok: true, id: automation.id };
}

/**
 * Turn a sequence on.
 *
 * Validated first, because a live automation with a broken pointer or an
 * empty send would fail quietly in a cron at 2am rather than in front of
 * whoever turned it on.
 */
export async function activateAutomationAction(
  id: string,
): Promise<Result<{ problems?: string[]; pendingApproval?: boolean }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };

  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  if (!parsed.success) {
    return { ok: false, error: "This sequence could not be read." };
  }
  const problems = validateFlow(parsed.data);
  if (problems.length > 0) {
    return { ok: false, error: problems.join(" ") };
  }

  /* Someone given Mailflow on its own asks; an admin turns it on. */
  if (!auth.isAdmin) {
    if (automation.status === "live") return { ok: false, error: "This sequence is already on." };
    if (automation.approvalStatus === "pending") {
      return { ok: false, error: "This is already waiting for approval." };
    }
    await repos().automation.update(id, {
      approvalStatus: "pending",
      approvalRequestedBy: auth.brokerId,
      approvalRequestedAt: new Date(),
      approvalNote: null,
    });
    await auditLog({
      actor: { type: "broker", id: auth.brokerId },
      action: "automation.approval.request",
      meta: { automationId: id, name: automation.name },
    });
    const emails = parsed.data.nodes.filter((n) => n.kind === "send" || n.kind === "survey").length;
    await notifyApprovers({
      kind: "sequence",
      id,
      name: automation.name,
      requesterId: auth.brokerId,
      detail: `It has ${emails} ${emails === 1 ? "email" : "emails"} and goes only to their own clients.`,
    });
    revalidatePath(`/marketing/automations/${id}`);
    revalidatePath("/marketing/automations");
    return { ok: true, pendingApproval: true };
  }

  await turnOn(id, automation.activatedAt, auth.brokerId, automation.name);
  /* An admin turning on something waiting for them is approving it. */
  if (automation.approvalStatus === "pending") {
    await repos().automation.update(id, {
      approvalStatus: null,
      approvedBy: auth.brokerId,
      approvedAt: new Date(),
      approvalNote: null,
    });
    if (automation.approvalRequestedBy) {
      await notifyRequester({
        kind: "sequence",
        id,
        name: automation.name,
        requesterId: automation.approvalRequestedBy,
        approverId: auth.brokerId,
        approved: true,
        detail: "It's on now, and starts with your clients at the next check.",
      });
    }
  }
  return { ok: true };
}

async function turnOn(id: string, activatedAt: Date | null, actorId: string, name: string) {
  await repos().automation.update(id, {
    status: "live",
    activatedAt: activatedAt ?? new Date(),
  });
  await auditLog({
    actor: { type: "broker", id: actorId },
    action: "automation.activate",
    meta: { automationId: id, name },
  });
  revalidatePath(`/marketing/automations/${id}`);
  revalidatePath("/marketing/automations");
}

/** The requester (or an admin) takes a request back, to change it. */
export async function withdrawAutomationApprovalAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;
  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  if (automation.approvalStatus !== "pending") return { ok: false, error: "Nothing is waiting for approval." };
  await repos().automation.update(id, { approvalStatus: null });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.approval.withdraw",
    meta: { automationId: id },
  });
  revalidatePath(`/marketing/automations/${id}`);
  revalidatePath("/marketing/automations");
  return { ok: true };
}

/** An admin approves: the sequence is checked again and turned on. */
export async function approveAutomationAction(id: string): Promise<Result> {
  const auth = await requireMailflowAdmin();
  if (!auth.ok) return auth;
  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (automation.approvalStatus !== "pending") return { ok: false, error: "Nothing is waiting for approval." };
  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  if (!parsed.success) return { ok: false, error: "This sequence could not be read." };
  const problems = validateFlow(parsed.data);
  if (problems.length > 0) return { ok: false, error: problems.join(" ") };

  await turnOn(id, automation.activatedAt, auth.brokerId, automation.name);
  await repos().automation.update(id, {
    approvalStatus: null,
    approvedBy: auth.brokerId,
    approvedAt: new Date(),
    approvalNote: null,
  });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.approval.approve",
    meta: { automationId: id, requestedBy: automation.approvalRequestedBy },
  });
  if (automation.approvalRequestedBy) {
    await notifyRequester({
      kind: "sequence",
      id,
      name: automation.name,
      requesterId: automation.approvalRequestedBy,
      approverId: auth.brokerId,
      approved: true,
      detail: "It's on now, and starts with your clients at the next check.",
    });
  }
  return { ok: true };
}

/** An admin sends it back with a note. */
export async function returnAutomationAction(id: string, note: string): Promise<Result> {
  const auth = await requireMailflowAdmin();
  if (!auth.ok) return auth;
  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (automation.approvalStatus !== "pending") return { ok: false, error: "Nothing is waiting for approval." };
  const trimmed = String(note ?? "").trim().slice(0, 1000);
  if (!trimmed) return { ok: false, error: "Say what needs changing." };
  await repos().automation.update(id, { approvalStatus: "returned", approvalNote: trimmed });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.approval.return",
    meta: { automationId: id, requestedBy: automation.approvalRequestedBy },
  });
  if (automation.approvalRequestedBy) {
    await notifyRequester({
      kind: "sequence",
      id,
      name: automation.name,
      requesterId: automation.approvalRequestedBy,
      approverId: auth.brokerId,
      approved: false,
      note: trimmed,
    });
  }
  revalidatePath(`/marketing/automations/${id}`);
  revalidatePath("/marketing/automations");
  return { ok: true };
}

/**
 * What a member may change right now. Their sequence can't be changed
 * while it's on (pause it; turning it back on needs approval again) or
 * while it's waiting for approval (withdraw first).
 */
function memberMayEdit(
  auth: { isAdmin: boolean },
  automation: { status: string; approvalStatus: string | null },
): string | null {
  if (auth.isAdmin) return null;
  if (automation.status === "live") {
    return "Pause the sequence to change it. Turning it back on needs approval again.";
  }
  if (automation.approvalStatus === "pending") {
    return "This is waiting for approval. Withdraw the request to make changes.";
  }
  return null;
}

/**
 * Stop new people entering. Contacts already partway through finish the
 * sequence — cutting them off mid-flow would leave someone who received
 * "I will follow up" never followed up.
 */
export async function pauseAutomationAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };

  await repos().automation.update(id, { status: "paused" });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.pause",
    meta: { automationId: id },
  });
  revalidatePath(`/marketing/automations/${id}`);
  revalidatePath("/marketing/automations");
  return { ok: true };
}

export async function renameAutomationAction(
  id: string,
  name: string,
): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;
  const trimmed = name.trim().slice(0, 200);
  if (!trimmed) return { ok: false, error: "Give the sequence a name." };
  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  await repos().automation.update(id, { name: trimmed });
  revalidatePath(`/marketing/automations/${id}`);
  return { ok: true };
}

export async function deleteAutomationAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  if (automation.status === "live") {
    return {
      ok: false,
      error: "Pause the sequence before deleting it, so nobody is cut off mid-flow.",
    };
  }

  await repos().automation.remove(id);
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.delete",
    meta: { automationId: id, name: automation.name },
  });
  revalidatePath("/marketing/automations");
  return { ok: true };
}

/**
 * Point a sequence's trigger at a form or a tag.
 *
 * The one thing a template cannot decide for the broker, so it is the
 * one thing they have to set before a sequence will run. Refused while
 * the sequence is live: changing what starts a running automation
 * halfway through would leave whoever is partway along it enrolled by
 * a rule that no longer exists, and the fix is to pause, change, and
 * turn it back on.
 */
export async function setTriggerTargetAction(
  id: string,
  target: string,
): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  const locked = memberMayEdit(auth, automation);
  if (locked) return { ok: false, error: locked };
  if (automation.status === "live") {
    return { ok: false, error: "Pause the sequence before changing what starts it." };
  }

  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  if (!parsed.success) {
    return { ok: false, error: "This sequence could not be read." };
  }

  const trigger = parsed.data.trigger;
  const chosen = target.trim();
  if (!chosen) return { ok: false, error: "Pick one first." };

  let next;
  if (trigger.kind === "form-submission") {
    const form = await repos().form.get(chosen);
    if (!form) return { ok: false, error: "That form no longer exists." };
    next = { ...trigger, formId: chosen };
  } else if (trigger.kind === "tag-added") {
    next = { ...trigger, tag: chosen };
  } else {
    return { ok: false, error: "This sequence's trigger is not one you pick." };
  }

  await repos().automation.update(id, {
    flow: { ...parsed.data, trigger: next },
  });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.set-trigger",
    meta: { automationId: id, kind: trigger.kind, target: chosen },
  });
  revalidatePath(`/marketing/automations/${id}`);
  return { ok: true };
}

/**
 * Change what one step says or how long it waits.
 *
 * Allowed while the sequence is live, unlike the trigger: the shape of
 * the sequence stays as it was, so nobody partway along is stranded.
 * A changed wait applies to whoever is already waiting at that step,
 * because the engine reads it each time it checks.
 */
export async function updateAutomationStepAction(
  id: string,
  nodeId: string,
  patch: StepPatch,
): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  const locked = memberMayEdit(auth, automation);
  if (locked) return { ok: false, error: locked };
  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  if (!parsed.success) return { ok: false, error: "This sequence could not be read." };

  const edited = applyStepEdit(parsed.data, nodeId, patch);
  if (!edited.ok) return edited;
  const checked = AutomationFlowSchema.safeParse(edited.flow);
  if (!checked.success) return { ok: false, error: "That change would break the sequence." };

  await repos().automation.update(id, { flow: checked.data });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.edit-step",
    meta: { automationId: id, nodeId, fields: Object.keys(patch) },
  });
  revalidatePath(`/marketing/automations/${id}`);
  return { ok: true };
}

/**
 * Set or clear a sequence's goal. Allowed while live: a goal only ever
 * stops someone early, so adding one can't send anybody an email they
 * wouldn't otherwise have had. It takes effect at each person's next
 * step.
 */
export async function setAutomationGoalAction(
  id: string,
  goal: Goal | null,
): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  if (!parsed.success) return { ok: false, error: "This sequence could not be read." };

  let next: Goal | undefined;
  if (goal) {
    const checked = GoalSchema.safeParse(goal);
    if (!checked.success) return { ok: false, error: "That goal isn't complete." };
    next = checked.data;
    if (next.kind === "stage") {
      const known = new Set(STAGES.map((s) => s.id as string));
      const stageIds = [...new Set(next.stageIds)].filter((s) => known.has(s));
      if (stageIds.length === 0) return { ok: false, error: "Pick at least one stage." };
      next = { kind: "stage", stageIds };
    }
  }

  const { goal: _previous, ...rest } = parsed.data;
  void _previous;
  await repos().automation.update(id, {
    flow: next ? { ...rest, goal: next } : rest,
  });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.set-goal",
    meta: { automationId: id, goal: next ?? null, previous: parsed.data.goal ?? null },
  });
  revalidatePath(`/marketing/automations/${id}`);
  return { ok: true };
}

/**
 * Which date starts a date sequence, and how far before or after it.
 * Pause first, for the same reason as the form and tag triggers.
 */
export async function setDateTriggerAction(
  id: string,
  input: { fieldId: string; days: number; when: "before" | "after" },
): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false, error: "Sequence not found." };
  if (!mayActAs(auth, automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  const locked = memberMayEdit(auth, automation);
  if (locked) return { ok: false, error: locked };
  if (automation.status === "live") {
    return { ok: false, error: "Pause the sequence before changing what starts it." };
  }
  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  if (!parsed.success) return { ok: false, error: "This sequence could not be read." };
  if (parsed.data.trigger.kind !== "date") {
    return { ok: false, error: "This sequence doesn't start from a date." };
  }

  const { dateFields } = await currentSettings();
  if (!dateFields.some((f) => f.id === input.fieldId)) {
    return { ok: false, error: "Pick one of the dates in Settings." };
  }
  if (!Number.isInteger(input.days) || input.days < 0 || input.days > 730) {
    return { ok: false, error: "Use 0 to 730 days." };
  }
  if (input.when !== "before" && input.when !== "after") {
    return { ok: false, error: "Before or after?" };
  }

  const trigger = { kind: "date" as const, fieldId: input.fieldId, days: input.days, when: input.when };
  await repos().automation.update(id, { flow: { ...parsed.data, trigger } });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.set-trigger",
    meta: { automationId: id, kind: "date", ...input },
  });
  revalidatePath(`/marketing/automations/${id}`);
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Changing the shape: adding and removing steps                              */
/* -------------------------------------------------------------------------- */

const SlotSchema = z.object({
  afterId: z.string().max(80).nullable(),
  branch: z.enum(["yes", "no"]).optional(),
});

const NewStepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("send") }),
  z.object({ kind: z.literal("delay"), days: z.number().int() }),
  z.object({
    kind: z.literal("condition"),
    check: z.enum(["opened", "clicked"]),
    withinDays: z.number().int(),
    endWhen: z.enum(["yes", "no"]),
  }),
]);

const PAUSE_FIRST =
  "Pause the sequence to add or remove steps. Everyone partway through waits where they are until you turn it back on.";

/** The sequence, if its shape may change now. */
async function shapeEditable(id: string) {
  const automation = await repos().automation.get(id);
  if (!automation) return { ok: false as const, error: "Sequence not found." };
  if (automation.status === "live") return { ok: false as const, error: PAUSE_FIRST };
  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  if (!parsed.success) return { ok: false as const, error: "This sequence could not be read." };
  return { ok: true as const, automation, flow: parsed.data };
}

/**
 * Add an email, a wait or an opened/clicked check. Draft or paused
 * only: paused holds everyone still, so a new step is simply there when
 * they reach it. A new email has no subject, so the sequence can't be
 * turned on until it's written.
 */
export async function insertAutomationStepAction(
  id: string,
  slot: unknown,
  step: unknown,
): Promise<Result<{ nodeId: string }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;
  const slotParsed = SlotSchema.safeParse(slot);
  const stepParsed = NewStepSchema.safeParse(step);
  if (!slotParsed.success || !stepParsed.success) {
    return { ok: false, error: "That step couldn't be added." };
  }

  const current = await shapeEditable(id);
  if (!current.ok) return current;
  if (!mayActAs(auth, current.automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  const lockedShape = memberMayEdit(auth, current.automation);
  if (lockedShape) return { ok: false, error: lockedShape };

  const nodeId = `step-${randomUUID().slice(0, 8)}`;
  const inserted = insertStep(current.flow, slotParsed.data, stepParsed.data, nodeId);
  if (!inserted.ok) return inserted;
  const checked = AutomationFlowSchema.safeParse(inserted.flow);
  if (!checked.success) return { ok: false, error: "That change would break the sequence." };

  await repos().automation.update(id, { flow: checked.data });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.add-step",
    meta: { automationId: id, nodeId, kind: stepParsed.data.kind, after: slotParsed.data.afterId },
  });
  revalidatePath(`/marketing/automations/${id}`);
  return { ok: true, nodeId };
}

/**
 * Take a step out and join the steps either side. For a condition or
 * split, `keep` says which path carries on; the other path goes with
 * it. Refused while anyone is sitting on a step it would remove.
 */
export async function removeAutomationStepAction(
  id: string,
  nodeId: string,
  keep?: "yes" | "no",
): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;
  if (keep !== undefined && keep !== "yes" && keep !== "no") {
    return { ok: false, error: "Choose which path to keep." };
  }

  const current = await shapeEditable(id);
  if (!current.ok) return current;
  if (!mayActAs(auth, current.automation.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  const lockedShape = memberMayEdit(auth, current.automation);
  if (lockedShape) return { ok: false, error: lockedShape };

  const activeAt = await repos().automation.activeRunsByNode(id);
  const removed = removeStep(current.flow, nodeId, activeAt, keep);
  if (!removed.ok) return removed;
  const checked = AutomationFlowSchema.safeParse(removed.flow);
  if (!checked.success) return { ok: false, error: "That change would break the sequence." };

  await repos().automation.update(id, { flow: checked.data });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "automation.remove-step",
    meta: {
      automationId: id,
      nodeId,
      keep: keep ?? null,
      removed: current.flow.nodes.length - checked.data.nodes.length,
    },
  });
  revalidatePath(`/marketing/automations/${id}`);
  return { ok: true };
}
