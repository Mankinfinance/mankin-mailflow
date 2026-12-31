"use server";

import { FOOTER_KINDS } from "@/lib/campaigns/merge";

import { checkedGreeting, nameIssue } from "@/lib/campaigns/names";
import { revalidatePath } from "next/cache";
import { repos } from "@/lib/db/repos";
import { notifyApprovers, notifyRequester } from "@/lib/mailflow/approval";
import {
  OWN_NAME_ONLY,
  clientScopeFor,
  mayActAs,
  requireMailflow,
  requireMailflowAdmin,
} from "@/lib/auth/mailflow-access";
import { blockedForCampaign } from "@/lib/campaigns/preferences";
import { auditLog } from "@/lib/audit";
import { currentSettings } from "@/lib/mailflow/current-settings";
import { getSalestrekkerClient } from "@/lib/clients/salestrekker";
import { listSettlements } from "@/lib/settlements-store";
import { TEAM } from "@/lib/team";
import type { NewCampaignRecipient } from "@/lib/db/schema";
import { MERGE_FIELDS, baseFields, resolveAudience } from "@/lib/campaigns/audience";
import { unknownMergeFields } from "@/lib/campaigns/merge";
import { assignVariants } from "@/lib/campaigns/ab-test";
import {
  sendOneCampaignEmail,
  dispatchCampaignBatch,
  FIRST_BATCH_SIZE,
} from "@/lib/campaigns/send";
import {
  AudienceFilterSchema,
  defaultAudienceFilter,
  isEditable,
  type AudienceFilter,
  type AudienceMember,
  type CampaignStatus,
} from "@/lib/campaigns/types";

/**
 * Server actions behind the campaigns surface.
 *
 * Every one of them is admin-gated. A campaign reaches the whole
 * back-book in one click and carries the firm's name into hundreds of
 * inboxes — that is a business-wide action, unlike the one-to-one
 * comms any broker can send from their own deals.
 */

type Result<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : T))
  | { ok: false; error: string };

/* -------------------------------------------------------------------------- */
/* Drafting                                                                   */
/* -------------------------------------------------------------------------- */

export async function createCampaignAction(
  name: string,
): Promise<Result<{ id: string }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Give the campaign a name." };

  const campaign = await repos().campaign.create({
    name: trimmed,
    subject: "",
    body: "",
    status: "draft",
    audience: defaultAudienceFilter(),
    fromBrokerId: auth.brokerId,
    createdBy: auth.brokerId,
  });

  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.create",
    meta: { campaignId: campaign.id, name: trimmed },
  });
  revalidatePath("/marketing/campaigns");
  return { ok: true, id: campaign.id };
}

export interface CampaignDraftInput {
  id: string;
  name: string;
  subject: string;
  preheader: string;
  subjectB: string;
  abTestPercent: number;
  body: string;
  fromBrokerId: string;
  audience: unknown;
  trackOpens: boolean;
  trackClicks: boolean;
  /** A topic id from Settings, or empty for none. */
  topicId?: string;
  /** Which footer: "client" or "partner". Omitted keeps what's saved. */
  footer?: string;
}

export async function saveCampaignAction(
  input: CampaignDraftInput,
): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const campaign = await repos().campaign.get(input.id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (!isEditable(campaign.status as CampaignStatus)) {
    return {
      ok: false,
      error: `A campaign that is ${campaign.status} can no longer be edited.`,
    };
  }
  /* A member writes and sends only as themselves: they can't edit
     someone else's campaign, or switch theirs to another sender. */
  if (!mayActAs(auth, campaign.fromBrokerId) || !mayActAs(auth, input.fromBrokerId)) {
    return { ok: false, error: OWN_NAME_ONLY };
  }
  if (!auth.isAdmin && campaign.approvalStatus === "pending") {
    return { ok: false, error: "This is waiting for approval. Withdraw the request to make changes." };
  }
  /* Once it has started sending, only an admin changes it: otherwise an
     approved campaign could be paused, rewritten and resumed. */
  if (!auth.isAdmin && campaign.status !== "draft") {
    return { ok: false, error: "Ask an admin to change a campaign that has started sending." };
  }

  const parsed = AudienceFilterSchema.safeParse(input.audience);
  if (!parsed.success) {
    return { ok: false, error: "That audience filter isn't valid." };
  }

  /* Server actions take any JSON a caller sends, whatever the editor
     would have allowed, so the bounds are checked here. */
  if (!TEAM.some((m) => m.id === input.fromBrokerId && m.email)) {
    return { ok: false, error: "Choose who the campaign comes from." };
  }
  if (
    !Number.isInteger(input.abTestPercent) ||
    input.abTestPercent < 0 ||
    input.abTestPercent > 50
  ) {
    return { ok: false, error: "The test share is 0% to 50%." };
  }
  if (
    input.name.length > 200 ||
    input.subject.length > 300 ||
    input.subjectB.length > 300 ||
    (input.preheader ?? "").length > 200
  ) {
    return { ok: false, error: "Keep the name and subject lines shorter." };
  }
  if (input.body.length > 100_000) {
    return { ok: false, error: "That email is too long to send." };
  }
  if (input.footer !== undefined && !(FOOTER_KINDS as readonly string[]).includes(input.footer)) {
    return { ok: false, error: "Choose who the campaign is for." };
  }
  const topicId = (input.topicId ?? "").trim() || null;
  if (topicId && !(await currentSettings()).topics.some((t) => t.id === topicId)) {
    return { ok: false, error: "That topic no longer exists. Pick another in the send settings." };
  }

  await repos().campaign.update(input.id, {
    name: input.name.trim(),
    subject: input.subject,
    preheader: (input.preheader ?? "").trim(),
    // Empty string means no test; stored as null so the column reads
    // the same way everywhere that checks it.
    subjectB: input.subjectB.trim() ? input.subjectB : null,
    abTestPercent: input.abTestPercent,
    body: input.body,
    fromBrokerId: input.fromBrokerId,
    audience: parsed.data,
    trackOpens: input.trackOpens,
    trackClicks: input.trackClicks,
    ...(input.footer !== undefined ? { footer: input.footer } : {}),
    topicId,
  });
  /* Who changed what goes out to clients. The body itself is in the
     campaign; the log records that it changed, and the things that
     decide who receives it and from whom. */
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.save",
    meta: {
      campaignId: input.id,
      name: input.name.trim(),
      fromBrokerId: input.fromBrokerId,
      fromBrokerIdBefore: campaign.fromBrokerId,
      subjectChanged: input.subject !== campaign.subject,
      bodyChanged: input.body !== campaign.body,
      audience: parsed.data,
      topicId,
      footer: input.footer ?? campaign.footer,
    },
  });

  revalidatePath(`/marketing/campaigns/${input.id}`);
  return { ok: true };
}

/**
 * Copy a campaign into a new draft: the words, the subject lines, the
 * sender, the audience and the tracking. Not the schedule, the send
 * record or the results - a copy starts from nothing having happened.
 * For the monthly rate update and the like, which are last month's
 * email with this month's numbers.
 */
export async function duplicateCampaignAction(
  id: string,
): Promise<Result<{ id: string }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const original = await repos().campaign.get(id);
  if (!original) return { ok: false, error: "That campaign no longer exists." };

  const copy = await repos().campaign.create({
    name: `${original.name} (copy)`.slice(0, 200),
    subject: original.subject,
    preheader: original.preheader ?? "",
    topicId: original.topicId ?? null,
    body: original.body,
    status: "draft",
    audience: original.audience,
    /* A member's copy of someone else's campaign comes from them. */
    fromBrokerId: auth.isAdmin ? original.fromBrokerId : auth.brokerId,
    createdBy: auth.brokerId,
    trackOpens: original.trackOpens,
    trackClicks: original.trackClicks,
    footer: original.footer,
    subjectB: original.subjectB,
    abTestPercent: original.abTestPercent,
  });

  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.duplicate",
    meta: { campaignId: copy.id, copiedFrom: original.id },
  });
  revalidatePath("/marketing/campaigns");
  return { ok: true, id: copy.id };
}

export async function deleteCampaignAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const campaign = await repos().campaign.get(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (!mayActAs(auth, campaign.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  if (campaign.status === "sending") {
    return {
      ok: false,
      error: "Pause the campaign before deleting it, so a batch isn't mid-flight.",
    };
  }

  await repos().campaign.remove(id);
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.delete",
    meta: { campaignId: id, name: campaign.name },
  });
  revalidatePath("/marketing/campaigns");
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Audience preview                                                           */
/* -------------------------------------------------------------------------- */

export interface AudiencePreview {
  /** Everyone the rules matched, before any subtraction. The rail shows
   *  the arithmetic rather than hiding it, so this is the starting term. */
  matched: number;
  /** People who would actually be mailed. */
  count: number;
  /** Records dropped for having no email on file. */
  droppedNoEmail: number;
  /** Records dropped because another source already had the address. */
  droppedDuplicate: number;
  /** Matched, but on the do-not-market list. */
  suppressed: number;
  /** Matched, but opted out of this campaign's topic. */
  optedOut: number;
  /** Recipients whose greeting won't read right, worst first (at most
   *  300 listed; the counts cover everyone). */
  nameChecks: {
    fix: number;
    check: number;
    people: Array<{
      name: string;
      email: string;
      greeting: string;
      severity: "fix" | "check";
      reason: string;
      source: string;
      /** Where to correct it. */
      fixIn: string;
    }>;
  };
  /** First few recipients, so the broker can sanity-check the segment. */
  sample: Array<{
    name: string;
    email: string;
    source: string;
    /** "ANZ · settled Mar 2023" — enough to recognise the segment. */
    context: string;
  }>;
}

/**
 * Count and sample an audience without saving anything. Drives the live
 * "this reaches N people" readout in the editor, so a broker can feel
 * out a segment before committing to it.
 */
export async function previewAudienceAction(
  filter: unknown,
  topicId?: string | null,
  /** Who the campaign sends as: their clients only, unless an admin. */
  fromBrokerId?: string,
): Promise<Result<{ preview: AudiencePreview }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const parsed = AudienceFilterSchema.safeParse(filter);
  if (!parsed.success) {
    return { ok: false, error: "That audience filter isn't valid." };
  }

  const sender = auth.isAdmin && fromBrokerId ? fromBrokerId : auth.brokerId;
  const resolved = await resolveFor(parsed.data, await clientScopeFor(sender));
  const { suppressed, optedOut } = await blockedForCampaign(
    resolved.members.map((m) => m.email),
    typeof topicId === "string" && topicId ? topicId : null,
  );
  const mailable = resolved.members.filter(
    (m) => !suppressed.has(m.email) && !optedOut.has(m.email),
  );

  return {
    ok: true,
    preview: {
      matched:
        resolved.members.length +
        resolved.droppedNoEmail +
        resolved.droppedDuplicate,
      count: mailable.length,
      droppedNoEmail: resolved.droppedNoEmail,
      droppedDuplicate: resolved.droppedDuplicate,
      suppressed: suppressed.size,
      optedOut: [...optedOut].filter((e) => !suppressed.has(e)).length,
      nameChecks: nameChecksFor(mailable),
      sample: mailable.slice(0, 8).map((m) => ({
        name: m.name,
        email: m.email,
        source:
          m.sourceKind === "settlements"
            ? "Back-book"
            : m.sourceKind === "deals"
              ? "Pipeline"
              : "Your list",
        context: sampleContext(m),
      })),
    },
  };
}

const SOURCE_NAMES: Record<string, string> = {
  settlements: "Back-book",
  deals: "Pipeline",
  contacts: "Your list",
};
const FIX_IN: Record<string, string> = {
  settlements: "Salestrekker; it updates here on the next commission import",
  deals: "Salestrekker, on the deal's applicants",
  contacts: "Subscribers, in Mailflow",
};

/** Who will be greeted wrongly, and where to put it right. */
function nameChecksFor(
  members: Array<{ name: string; email: string; firstName: string; sourceKind: string }>,
): AudiencePreview["nameChecks"] {
  const found = members.flatMap((m) => {
    const greeting = checkedGreeting(m.firstName);
    const issue = nameIssue(m.name, greeting);
    if (!issue) return [];
    return [
      {
        name: m.name,
        email: m.email,
        greeting,
        ...issue,
        source: SOURCE_NAMES[m.sourceKind] ?? m.sourceKind,
        fixIn: FIX_IN[m.sourceKind] ?? "the client's record",
      },
    ];
  });
  found.sort((a, b) => (a.severity === b.severity ? a.name.localeCompare(b.name) : a.severity === "fix" ? -1 : 1));
  return {
    fix: found.filter((f) => f.severity === "fix").length,
    check: found.filter((f) => f.severity === "check").length,
    people: found.slice(0, 300),
  };
}

/** The one line under a sample name: enough to recognise which segment
 *  this person came from without opening their record. */
function sampleContext(m: {
  sourceKind: string;
  fields: Record<string, string>;
}): string {
  const parts: string[] = [];
  if (m.fields.lender) parts.push(m.fields.lender);
  if (m.sourceKind === "settlements" && m.fields.settlement_date) {
    // "15 March 2023" → "settled Mar 2023"
    const d = new Date(m.fields.settlement_date);
    if (!Number.isNaN(d.getTime())) {
      parts.push(
        `settled ${d.toLocaleDateString("en-AU", { month: "short", year: "numeric" })}`,
      );
    }
  }
  return parts.join(" · ");
}

/**
 * The recipients a filter reaches. `scopeTo` is a broker id when the
 * sender may only reach their own clients (see clientScopeFor): it
 * replaces whatever broker filter was chosen, so it can't be widened
 * from the browser.
 */
async function resolveFor(chosen: AudienceFilter, scopeTo: string | null) {
  const filter: AudienceFilter = scopeTo ? { ...chosen, brokerIds: [scopeTo] } : chosen;
  const needsTags =
    filter.includeTags.length > 0 || filter.excludeTags.length > 0;
  const [settlements, deals, tagRows, contacts] = await Promise.all([
    filter.sources.includes("settlements") ? listSettlements() : [],
    filter.sources.includes("deals")
      ? getSalestrekkerClient().listDeals()
      : [],
    // Only paid for when the filter actually mentions a tag.
    needsTags ? repos().contactTag.list() : [],
    filter.sources.includes("contacts") ? repos().marketingContact.list() : [],
  ]);

  const tagsByEmail: Record<string, string[]> = {};
  for (const row of tagRows) {
    (tagsByEmail[row.email] ??= []).push(row.tag);
  }

  /* A follow-up narrows to the people an earlier campaign reached and
     who never opened it. Recomputed on every preview rather than frozen
     at creation, so someone who opens the original tomorrow drops out
     of the follow-up — which is the whole point of sending one. */
  let restrictToEmails: string[] | undefined;
  if (filter.nonOpenersOf) {
    const earlier = await repos().campaign.listRecipients(filter.nonOpenersOf, {
      limit: 20_000,
    });
    restrictToEmails = earlier
      /* A click or a reply means they read it, even with the open
         unrecorded (images off): they've heard from us. */
      .filter((r) => r.status === "sent" && r.openedAt === null && r.clickedAt === null && r.repliedAt === null)
      .map((r) => r.email);
  }

  const engagement =
    filter.engagedWithinDays !== null || filter.quietForDays !== null || filter.skipQuietForDays !== null
      ? await repos().campaign.engagementByEmail()
      : undefined;

  return resolveAudience({
    filter,
    settlements,
    deals,
    contacts,
    tagsByEmail,
    restrictToEmails,
    engagement,
  });
}

/* -------------------------------------------------------------------------- */
/* Test send                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Mail one copy to the signed-in broker, merged against the first real
 * recipient the audience produces. Reviewing a preview built from
 * placeholder values is how a broken merge field reaches 400 people —
 * this renders exactly what a customer would receive.
 */
export async function sendTestAction(
  id: string,
  /** Team member ids to send the test to; just you when omitted. */
  teamIds?: string[],
): Promise<Result<{ to: string }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const campaign = await repos().campaign.get(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (!mayActAs(auth, campaign.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  if (!campaign.subject.trim() || !campaign.body.trim()) {
    return { ok: false, error: "Write a subject and a body first." };
  }

  const filter = AudienceFilterSchema.parse(campaign.audience);
  const resolved = await resolveFor(filter, await clientScopeFor(campaign.fromBrokerId));
  const standIn: AudienceMember | undefined = resolved.members[0];

  /* Only the team's own mailboxes: a test never reaches a client. */
  const ids = Array.isArray(teamIds) && teamIds.length > 0 ? [...new Set(teamIds)] : [auth.brokerId];
  if (ids.length > 10) return { ok: false, error: "Send a test to 10 people at most." };
  const recipients = ids.map((tid) => TEAM.find((m) => m.id === tid && m.email));
  if (recipients.some((m) => !m)) {
    return {
      ok: false,
      error: ids.length === 1 && ids[0] === auth.brokerId
        ? "Your team profile has no email address."
        : "Tests only go to people on the team.",
    };
  }
  const addresses = recipients.map((m) => m!.email);
  /* Anyone but you gets "[Test]" in the subject, so nobody mistakes it
     for the real thing. */
  const forOthers = ids.some((tid) => tid !== auth.brokerId);
  const asSent = forOthers ? { ...campaign, subject: `[Test] ${campaign.subject}` } : campaign;

  for (const [i, to] of addresses.entries()) {
    /* A test greets the person receiving it ("Hi Maddison"), never the
       client standing in for the audience. The stand-in's other details
       (loan amount, lender) still fill the merge fields so the email
       reads as the real thing; with nobody in the audience yet, the
       sender's own details and booking link do. The links carry the
       tester's address, so clicking Unsubscribe in a test can't
       unsubscribe a client. */
    const self = recipients[i]!;
    const [selfFirst, ...rest] = self.name.trim().split(/\s+/);
    try {
      await sendOneCampaignEmail({
        campaign: asSent,
        recipient: {
          email: to,
          name: self.name,
          firstName: selfFirst,
          fields: {
            ...(standIn?.fields ?? baseFields(campaign.fromBrokerId)),
            first_name: selfFirst,
            last_name: rest.join(" "),
            full_name: self.name,
          },
          // A test send always shows subject A: the broker is checking
          // the wording, not participating in the experiment.
          variant: "a",
        },
        toOverride: to,
      });
    } catch (err) {
      return {
        ok: false,
        error: `${err instanceof Error ? err.message : String(err)} (sending to ${to})`,
      };
    }
  }

  const to = addresses.join(", ");
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.test.send",
    meta: { campaignId: id, to },
  });
  return { ok: true, to };
}

/* -------------------------------------------------------------------------- */
/* Sending                                                                    */
/* -------------------------------------------------------------------------- */

export interface StartCampaignInput {
  id: string;
  /** ISO datetime to hold until, or null to start now. */
  scheduledFor: string | null;
}

/**
 * Resolve the audience into a fixed recipient list and hand the campaign
 * to the cron.
 *
 * The list is frozen here rather than re-derived at send time: a
 * campaign a broker reviewed on Monday should reach the people they
 * reviewed it against, not whoever happens to match on Thursday.
 */
export async function startCampaignAction(
  input: StartCampaignInput,
): Promise<Result<{ recipients: number; scheduled: boolean; pendingApproval?: boolean }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const campaign = await repos().campaign.get(input.id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (!mayActAs(auth, campaign.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };

  /* Someone given Mailflow on its own doesn't send: they ask. Every
     check runs now, so what reaches the admin is ready to go. */
  if (!auth.isAdmin) {
    if (campaign.approvalStatus === "pending") {
      return { ok: false, error: "This is already waiting for approval." };
    }
    const checked = await launchCampaign(campaign, input.scheduledFor, auth.brokerId, { dryRun: true });
    if (!checked.ok) return checked;
    const scheduledFor = input.scheduledFor ? new Date(input.scheduledFor) : null;
    await repos().campaign.update(campaign.id, {
      approvalStatus: "pending",
      approvalRequestedBy: auth.brokerId,
      approvalRequestedAt: new Date(),
      approvalScheduledFor: scheduledFor && scheduledFor > new Date() ? scheduledFor : null,
      approvalNote: null,
    });
    await auditLog({
      actor: { type: "broker", id: auth.brokerId },
      action: "campaign.approval.request",
      meta: { campaignId: campaign.id, name: campaign.name, recipients: checked.recipients },
    });
    await notifyApprovers({
      kind: "campaign",
      id: campaign.id,
      name: campaign.name,
      requesterId: auth.brokerId,
      detail: `It would go to ${checked.recipients} ${checked.recipients === 1 ? "client" : "clients"}${
        scheduledFor && scheduledFor > new Date()
          ? `, from ${scheduledFor.toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Sydney" })}`
          : " as soon as you approve it"
      }. Subject: "${campaign.subject}".`,
    });
    revalidatePath(`/marketing/campaigns/${campaign.id}`);
    revalidatePath("/marketing/campaigns");
    return { ok: true, recipients: checked.recipients, scheduled: false, pendingApproval: true };
  }

  const launched = await launchCampaign(campaign, input.scheduledFor, auth.brokerId);
  if (!launched.ok) return launched;
  /* An admin pressing Send on something waiting for them is approving it. */
  if (campaign.approvalStatus === "pending") {
    await repos().campaign.update(campaign.id, {
      approvalStatus: null,
      approvedBy: auth.brokerId,
      approvedAt: new Date(),
      approvalNote: null,
    });
    if (campaign.approvalRequestedBy) {
      await notifyRequester({
        kind: "campaign",
        id: campaign.id,
        name: campaign.name,
        requesterId: campaign.approvalRequestedBy,
        approverId: auth.brokerId,
        approved: true,
        detail: launched.scheduled
          ? `It's scheduled, for ${launched.recipients} clients.`
          : `It's sending now, to ${launched.recipients} clients.`,
      });
    }
  }
  revalidatePath(`/marketing/campaigns/${campaign.id}`);
  revalidatePath("/marketing/campaigns");
  return launched;
}

/**
 * Check a campaign can go, and (unless dryRun) freeze its recipients
 * and start or schedule it. Shared by an admin's Send and an admin's
 * approval of someone else's request.
 */
async function launchCampaign(
  campaign: NonNullable<Awaited<ReturnType<ReturnType<typeof repos>["campaign"]["get"]>>>,
  scheduledForIso: string | null,
  actorId: string,
  opts: { dryRun?: boolean } = {},
): Promise<Result<{ recipients: number; scheduled: boolean }>> {
  if (!isEditable(campaign.status as CampaignStatus)) {
    return { ok: false, error: `This campaign is already ${campaign.status}.` };
  }
  if (!campaign.subject.trim() || !campaign.body.trim()) {
    return { ok: false, error: "Write a subject and a body first." };
  }

  // Starting resolves a fresh recipient list, which replaces the old one.
  // On a campaign that has already mailed people that would both lose the
  // record of who received it and send them a second copy — resuming is
  // the path back for those, not sending again.
  const existing = await repos().campaign.stats(campaign.id);
  if (existing.sent > 0) {
    return {
      ok: false,
      error: `This campaign has already gone to ${existing.sent} ${
        existing.sent === 1 ? "person" : "people"
      }. Resume it to send the rest, or copy it into a new campaign.`,
    };
  }

  const badFields = [
    ...unknownMergeFields(campaign.subject, MERGE_FIELDS),
    ...unknownMergeFields(campaign.preheader ?? "", MERGE_FIELDS),
    ...unknownMergeFields(campaign.body, MERGE_FIELDS),
  ];
  if (badFields.length) {
    return {
      ok: false,
      error: `Unknown merge field${badFields.length > 1 ? "s" : ""}: ${badFields
        .map((f) => `{{${f}}}`)
        .join(", ")}. Fix these before sending.`,
    };
  }

  const filter = AudienceFilterSchema.parse(campaign.audience);
  const resolved = await resolveFor(filter, await clientScopeFor(campaign.fromBrokerId));
  const { suppressed, optedOut } = await blockedForCampaign(
    resolved.members.map((m) => m.email),
    campaign.topicId,
  );
  const mailable = resolved.members.filter(
    (m) => !suppressed.has(m.email) && !optedOut.has(m.email),
  );
  if (mailable.length === 0) {
    return { ok: false, error: "This audience reaches nobody." };
  }

  if (opts.dryRun) return { ok: true, recipients: mailable.length, scheduled: false };

  /* A/B assignment happens here, once, at the same moment the audience
     is frozen. Assigning at send time would let a restart reshuffle who
     saw which subject, and the arms would stop meaning anything. */
  const testing = Boolean(campaign.subjectB?.trim());
  const variants = testing
    ? assignVariants(mailable.length, campaign.abTestPercent)
    : mailable.map(() => null);

  const rows: NewCampaignRecipient[] = mailable.map((m, i) => ({
    campaignId: campaign.id,
    email: m.email,
    name: m.name,
    firstName: m.firstName,
    sourceKind: m.sourceKind,
    sourceId: m.sourceId,
    fields: m.fields,
    variant: variants[i],
    // The holdback waits for a winner; everyone else goes now.
    status: testing && variants[i] === null ? "holdback" : "pending",
  }));
  const landed = await repos().campaign.setRecipients(campaign.id, rows);

  const scheduledFor = scheduledForIso ? new Date(scheduledForIso) : null;
  const scheduled = scheduledFor !== null && scheduledFor > new Date();

  await repos().campaign.update(campaign.id, {
    status: scheduled ? "scheduled" : "sending",
    scheduledFor: scheduled ? scheduledFor : null,
    startedAt: null,
    completedAt: null,
  });

  await auditLog({
    actor: { type: "broker", id: actorId },
    action: scheduled ? "campaign.schedule" : "campaign.start",
    meta: {
      campaignId: campaign.id,
      name: campaign.name,
      recipients: landed,
      scheduledFor: scheduledFor?.toISOString() ?? null,
    },
  });

  if (!scheduled) {
    // Send a small first batch straight away so the broker sees movement
    // rather than waiting up to 5 minutes for the cron's first pass. Kept
    // short deliberately: a server action has a far tighter budget than
    // the cron, and the cron drains the rest every 5 minutes.
    const fresh = await repos().campaign.get(campaign.id);
    if (fresh) {
      try {
        await dispatchCampaignBatch(fresh, { batchSize: FIRST_BATCH_SIZE });
      } catch (err) {
        console.error("[campaign] first batch failed", err);
      }
    }
  }

  return { ok: true, recipients: landed, scheduled };
}

/** The requester (or an admin) takes a request back, to change it. */
export async function withdrawCampaignApprovalAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;
  const campaign = await repos().campaign.get(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (!mayActAs(auth, campaign.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  if (campaign.approvalStatus !== "pending") return { ok: false, error: "Nothing is waiting for approval." };
  await repos().campaign.update(id, { approvalStatus: null, approvalScheduledFor: null });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.approval.withdraw",
    meta: { campaignId: id },
  });
  revalidatePath(`/marketing/campaigns/${id}`);
  revalidatePath("/marketing/campaigns");
  return { ok: true };
}

/**
 * An admin approves: the campaign starts (or is scheduled for the time
 * the requester chose, if that's still ahead) exactly as if they'd
 * pressed Send, still reaching only the sender's own clients.
 */
export async function approveCampaignAction(
  id: string,
): Promise<Result<{ recipients: number; scheduled: boolean }>> {
  const auth = await requireMailflowAdmin();
  if (!auth.ok) return auth;
  const campaign = await repos().campaign.get(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (campaign.approvalStatus !== "pending") return { ok: false, error: "Nothing is waiting for approval." };

  const when = campaign.approvalScheduledFor && campaign.approvalScheduledFor > new Date()
    ? campaign.approvalScheduledFor.toISOString()
    : null;
  const launched = await launchCampaign(campaign, when, auth.brokerId);
  if (!launched.ok) return launched;

  await repos().campaign.update(id, {
    approvalStatus: null,
    approvedBy: auth.brokerId,
    approvedAt: new Date(),
    approvalNote: null,
  });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.approval.approve",
    meta: { campaignId: id, requestedBy: campaign.approvalRequestedBy, recipients: launched.recipients },
  });
  if (campaign.approvalRequestedBy) {
    await notifyRequester({
      kind: "campaign",
      id,
      name: campaign.name,
      requesterId: campaign.approvalRequestedBy,
      approverId: auth.brokerId,
      approved: true,
      detail: launched.scheduled
        ? `It's scheduled, for ${launched.recipients} clients.`
        : `It's sending now, to ${launched.recipients} clients.`,
    });
  }
  revalidatePath(`/marketing/campaigns/${id}`);
  revalidatePath("/marketing/campaigns");
  return launched;
}

/** An admin sends it back with a note; the requester can change it and ask again. */
export async function returnCampaignAction(id: string, note: string): Promise<Result> {
  const auth = await requireMailflowAdmin();
  if (!auth.ok) return auth;
  const campaign = await repos().campaign.get(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (campaign.approvalStatus !== "pending") return { ok: false, error: "Nothing is waiting for approval." };
  const trimmed = String(note ?? "").trim().slice(0, 1000);
  if (!trimmed) return { ok: false, error: "Say what needs changing." };

  await repos().campaign.update(id, {
    approvalStatus: "returned",
    approvalNote: trimmed,
    approvalScheduledFor: null,
  });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.approval.return",
    meta: { campaignId: id, requestedBy: campaign.approvalRequestedBy },
  });
  if (campaign.approvalRequestedBy) {
    await notifyRequester({
      kind: "campaign",
      id,
      name: campaign.name,
      requesterId: campaign.approvalRequestedBy,
      approverId: auth.brokerId,
      approved: false,
      note: trimmed,
    });
  }
  revalidatePath(`/marketing/campaigns/${id}`);
  revalidatePath("/marketing/campaigns");
  return { ok: true };
}

/** Stop a send mid-flight. The queue is left intact so it can resume. */
export async function pauseCampaignAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const campaign = await repos().campaign.get(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (!mayActAs(auth, campaign.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  if (campaign.status !== "sending" && campaign.status !== "scheduled") {
    return { ok: false, error: `Nothing to pause — this is ${campaign.status}.` };
  }

  await repos().campaign.update(id, { status: "paused" });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.pause",
    meta: { campaignId: id },
  });
  revalidatePath(`/marketing/campaigns/${id}`);
  return { ok: true };
}

/** Put a paused campaign back in the cron's hands. */
export async function resumeCampaignAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const campaign = await repos().campaign.get(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (!mayActAs(auth, campaign.fromBrokerId)) return { ok: false, error: OWN_NAME_ONLY };
  if (campaign.status !== "paused") {
    return { ok: false, error: "Only a paused campaign can resume." };
  }

  await repos().campaign.update(id, { status: "sending", scheduledFor: null });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.resume",
    meta: { campaignId: id },
  });
  revalidatePath(`/marketing/campaigns/${id}`);
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Suppression list                                                           */
/* -------------------------------------------------------------------------- */

/** Add someone by hand — for the opt-outs that arrive by phone or reply
 *  rather than through the unsubscribe link. */
export async function suppressEmailAction(email: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const trimmed = email.trim().toLowerCase();
  if (!trimmed.includes("@")) {
    return { ok: false, error: "That doesn't look like an email address." };
  }

  await repos().campaign.suppress({
    email: trimmed,
    reason: "manual",
    addedBy: auth.brokerId,
  });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.suppress.manual",
    meta: { email: trimmed },
  });
  revalidatePath("/marketing/suppressions");
  return { ok: true };
}

/**
 * Add several addresses at once — the bulk action on the subscriber
 * list, for when a whole cohort asks off after a call round.
 *
 * Returns void rather than a result because the caller is a bulk button:
 * a partial failure is logged and the page refresh shows what actually
 * landed, which is more honest than a summary count that might not match
 * the register.
 */
export async function suppressManyAction(emails: string[]): Promise<void> {
  const auth = await requireMailflow();
  if (!auth.ok) return;

  for (const raw of emails) {
    const email = raw.trim().toLowerCase();
    if (!email.includes("@")) continue;
    try {
      await repos().campaign.suppress({
        email,
        reason: "manual",
        addedBy: auth.brokerId,
      });
    } catch (err) {
      console.error(`[campaign] bulk suppress failed for ${email}`, err);
    }
  }

  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.suppress.bulk",
    meta: { count: emails.length },
  });
  revalidatePath("/marketing/subscribers");
  revalidatePath("/marketing/suppressions");
}

/** Take someone off the do-not-market list — only ever on their own
 *  request, which is why it is audited by name. */
export async function unsuppressEmailAction(email: string): Promise<Result> {
  const auth = await requireMailflowAdmin();
  if (!auth.ok) return auth;

  await repos().campaign.unsuppress(email);
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.unsuppress",
    meta: { email: email.toLowerCase() },
  });
  revalidatePath("/marketing/suppressions");
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Saved segments                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Save the campaign's current audience as a named segment.
 *
 * The filter is copied out of the campaign, not linked to it. A segment
 * is a definition the firm reuses; a campaign's audience is a decision
 * already made. Linking them would let an edit to the segment change
 * who a scheduled campaign mails tonight.
 */
export async function saveSegmentAction(args: {
  name: string;
  description: string;
  filter: unknown;
}): Promise<Result<{ id: string }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const name = args.name.trim();
  if (!name) return { ok: false, error: "Give the segment a name." };

  const parsed = AudienceFilterSchema.safeParse(args.filter);
  if (!parsed.success) {
    return { ok: false, error: "That audience could not be read." };
  }

  /* Names are unique, and a broker re-saving under an existing name
     means "update it" rather than "fail". Matched case-insensitively so
     "Investors" and "investors" cannot both exist and diverge. */
  const existing = (await repos().segment.list()).find(
    (s) => s.name.toLowerCase() === name.toLowerCase(),
  );

  if (existing) {
    await repos().segment.update(existing.id, {
      name,
      description: args.description.trim(),
      filter: parsed.data,
    });
    await auditLog({
      actor: { type: "broker", id: auth.brokerId },
      action: "segment.update",
      meta: { segmentId: existing.id, name },
    });
    revalidatePath("/marketing/campaigns");
    return { ok: true, id: existing.id };
  }

  const created = await repos().segment.create({
    name,
    description: args.description.trim(),
    filter: parsed.data,
    createdBy: auth.brokerId,
  });
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "segment.create",
    meta: { segmentId: created.id, name },
  });
  revalidatePath("/marketing/campaigns");
  return { ok: true, id: created.id };
}

export async function deleteSegmentAction(id: string): Promise<Result> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const existing = await repos().segment.get(id);
  if (!existing) return { ok: true };

  await repos().segment.remove(id);
  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "segment.delete",
    meta: { segmentId: id, name: existing.name },
  });
  revalidatePath("/marketing/campaigns");
  return { ok: true };
}

/**
 * How many contacts a saved segment resolves to right now.
 *
 * Recomputed on request rather than stored, because that is the whole
 * point of a segment: the answer is meant to change as the book does.
 */
export async function segmentReachAction(
  id: string,
): Promise<Result<{ count: number }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const segment = await repos().segment.get(id);
  if (!segment) return { ok: false, error: "That segment no longer exists." };

  const parsed = AudienceFilterSchema.safeParse(segment.filter);
  if (!parsed.success) {
    return { ok: false, error: "That segment could not be read." };
  }

  const resolved = await resolveFor(parsed.data, auth.isAdmin ? null : auth.brokerId);
  return { ok: true, count: resolved.members.length };
}

/* -------------------------------------------------------------------------- */
/* Follow-up                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Start a follow-up to the people who never opened a campaign.
 *
 * The body is copied and the subject is left blank on purpose. Resending
 * the same subject to someone who already ignored it once is the most
 * common way this feature gets misused — the subject is the thing that
 * failed, so it is the thing to change.
 */
export async function followUpNonOpenersAction(
  campaignId: string,
): Promise<Result<{ id: string; reach: number }>> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;

  const original = await repos().campaign.get(campaignId);
  if (!original) return { ok: false, error: "That campaign no longer exists." };
  if (original.status !== "sent") {
    return {
      ok: false,
      error: "Wait until the campaign has finished sending.",
    };
  }

  const filter: AudienceFilter = {
    ...AudienceFilterSchema.parse(original.audience),
    nonOpenersOf: original.id,
  };

  const sender = auth.isAdmin ? original.fromBrokerId : auth.brokerId;
  const resolved = await resolveFor(filter, await clientScopeFor(sender));
  if (resolved.members.length === 0) {
    return {
      ok: false,
      error: "Everyone who received that campaign has opened it.",
    };
  }

  const campaign = await repos().campaign.create({
    name: `${original.name} — follow-up`,
    subject: "",
    body: original.body,
    status: "draft",
    audience: filter,
    fromBrokerId: sender,
    createdBy: auth.brokerId,
  });

  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: "campaign.followup.create",
    meta: {
      campaignId: campaign.id,
      followingUp: original.id,
      reach: resolved.members.length,
    },
  });
  revalidatePath("/marketing/campaigns");
  return { ok: true, id: campaign.id, reach: resolved.members.length };
}
