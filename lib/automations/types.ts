import { z } from "zod";

/**
 * The automation flow model.
 *
 * Nodes are a flat list with explicit pointers rather than a nested
 * tree. A tree reads more naturally on paper, but it makes "where is
 * this contact up to" a path through nested arrays, and every engine
 * operation a recursive walk. A flat map with `next` / `nextYes` /
 * `nextNo` means a run's position is one node id, which is what makes
 * the engine testable and a stuck run diagnosable.
 */

/* -------------------------------------------------------------------------- */
/* Triggers                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * What puts someone into the sequence. Both triggers are derived from
 * data the firm already has — no separate enrolment step, no list to
 * maintain. That is the whole reason a brokerage can run automations at
 * all: the book already knows who is due.
 */
export const TriggerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("settlement-anniversary"),
    /** Months after settlement, e.g. 12 for the annual review. */
    months: z.number().int().positive().default(12),
  }),
  z.object({
    kind: z.literal("pipeline-stage"),
    /** Stage the deal must be sitting in. */
    stageId: z.string(),
    /** How long it must have been there, in days. */
    afterDays: z.number().int().nonnegative().default(0),
  }),
  z.object({
    kind: z.literal("form-submission"),
    /** The form whose enquiries start this sequence. */
    formId: z.string(),
  }),
  z.object({
    kind: z.literal("tag-added"),
    /** Compared case-insensitively, as tags are everywhere else. */
    tag: z.string(),
  }),
  z.object({
    /**
     * A loan crosses a share of its original balance paid down.
     *
     * This is where the brokerage equivalent of a birthday trigger
     * lands. Mailchimp's is a date on a contact record; there is no
     * birthday in a commission file and inventing the field would ship
     * a trigger that never fires. What the book does hold is what the
     * loan started at and what it sits at now, and a client who has
     * paid off a quarter of their loan is in a genuinely different
     * conversation from one who has not — equity, a top-up, a review.
     * A milestone from real data beats a date we would have to guess.
     */
    kind: z.literal("equity-milestone"),
    /** e.g. 25 for "has paid down a quarter of the original balance". */
    percentPaidDown: z.number().int().positive().max(100).default(25),
  }),
  z.object({
    /**
     * A date kept against the contact (Settings > Key dates), e.g. "90
     * days before their fixed rate ends". Each person goes through it
     * once. Someone whose day passed more than a fortnight before the
     * sequence was turned on isn't started late.
     */
    kind: z.literal("date"),
    /** Id of a date field in Settings. Empty on a template until chosen. */
    fieldId: z.string(),
    days: z.number().int().min(0).max(730).default(90),
    when: z.enum(["before", "after"]).default("before"),
  }),
]);

export type Trigger = z.infer<typeof TriggerSchema>;

/* -------------------------------------------------------------------------- */
/* Nodes                                                                      */
/* -------------------------------------------------------------------------- */

export const NodeKindSchema = z.enum([
  "delay",
  "send",
  "condition",
  "exit",
  /** Sends a survey invitation carrying a signed, per-recipient link. */
  "survey",
  /** Mailchimp's "50/50 split" — two paths by share, not by question. */
  "split",
]);
export type NodeKind = z.infer<typeof NodeKindSchema>;

/**
 * What an If/Else can ask about the contact themselves, rather than
 * about the email they were last sent.
 *
 * Mailchimp's condition list is Birthday, VIP Status and Location —
 * facts about the person. Ours was only ever "did they open it", which
 * made every branch a question about the last send. These are the
 * brokerage's equivalents, drawn from the book: who the lender is,
 * what the loan is doing, who wrote it, what we have labelled them.
 *
 * Answered against the contact's CURRENT record, not the values frozen
 * when they entered. A branch asks a question about now — "are they
 * still with this lender" — and freezing it would have a sequence act
 * on a fact that stopped being true four months ago.
 */
export const DataConditionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tag"), tag: z.string() }),
  z.object({ kind: z.literal("lender"), codes: z.array(z.string()).min(1) }),
  z.object({
    kind: z.literal("balance"),
    /** Inclusive bounds in dollars. Either may be omitted for one-sided. */
    min: z.number().nonnegative().optional(),
    max: z.number().nonnegative().optional(),
  }),
  z.object({
    kind: z.literal("loan-age"),
    /** Inclusive bounds in months since settlement. */
    minMonths: z.number().int().nonnegative().optional(),
    maxMonths: z.number().int().nonnegative().optional(),
  }),
  z.object({ kind: z.literal("broker"), brokerIds: z.array(z.string()).min(1) }),
]);

export type DataCondition = z.infer<typeof DataConditionSchema>;

export const AutomationNodeSchema = z.object({
  id: z.string(),
  kind: NodeKindSchema,

  /** delay: how long to hold before continuing. */
  days: z.number().int().nonnegative().optional(),

  /** send: the email. Merge fields work exactly as in a campaign. */
  subject: z.string().optional(),
  body: z.string().optional(),
  /** A short label for the canvas, so a node reads without its subject. */
  label: z.string().optional(),

  /** condition: what to check about the most recent send. */
  check: z.enum(["opened", "clicked"]).optional(),
  /** How long to give it before deciding "no". */
  withinDays: z.number().int().positive().optional(),
  /**
   * condition: a question about the contact instead of the last send.
   *
   * Added alongside `check` rather than replacing it so every flow
   * already stored keeps parsing untouched — an engagement condition is
   * one with no `condition` set, which is exactly what the old rows
   * look like. When both are present this wins, and the editor only
   * ever sets one.
   */
  condition: DataConditionSchema.optional(),
  nextYes: z.string().nullable().optional(),
  nextNo: z.string().nullable().optional(),

  /** survey: which survey the invitation is for. */
  surveyId: z.string().optional(),

  /**
   * split: share of contacts taking the `nextYes` path, 1-99.
   *
   * Assigned by hashing the contact's address with the node id rather
   * than at random, so a run that is retried after a crash takes the
   * same path it took the first time. A random draw would re-roll on
   * every retry and could send one person down both branches.
   */
  splitPercent: z.number().int().min(1).max(99).optional(),

  /** exit: why the sequence ends here, shown on the canvas. */
  note: z.string().optional(),

  /** Everything except a condition continues to one place. */
  next: z.string().nullable().optional(),
});

export type AutomationNode = z.infer<typeof AutomationNodeSchema>;

/**
 * What the sequence is for. When a contact meets it, their run stops
 * there and counts as a success: nobody who has booked a call should
 * get "still thinking about it?" two days later.
 *
 * Checked before every step, against the contact as they are now.
 */
export const GoalSchema = z.discriminatedUnion("kind", [
  /** Their deal reaches one of these pipeline stages. */
  z.object({ kind: z.literal("stage"), stageIds: z.array(z.string()).min(1) }),
  /** Someone tags them, e.g. "booked". */
  z.object({ kind: z.literal("tag"), tag: z.string().trim().min(1).max(60) }),
  /** They click a link in any email of this sequence. */
  z.object({ kind: z.literal("clicked") }),
]);

export type Goal = z.infer<typeof GoalSchema>;

export function describeGoal(goal: Goal, stageLabel: (id: string) => string = (id) => id): string {
  switch (goal.kind) {
    case "stage":
      return `their deal reaches ${goal.stageIds.map(stageLabel).join(" or ")}`;
    case "tag":
      return `they are tagged "${goal.tag}"`;
    case "clicked":
      return "they click a link in any email of this sequence";
  }
}

export const AutomationFlowSchema = z.object({
  trigger: TriggerSchema,
  /** Optional. See GoalSchema. */
  goal: GoalSchema.optional(),
  /** Where a newly enrolled contact starts. */
  entryNodeId: z.string(),
  nodes: z.array(AutomationNodeSchema),
});

export type AutomationFlow = z.infer<typeof AutomationFlowSchema>;

export const AutomationStatusSchema = z.enum(["draft", "live", "paused"]);
export type AutomationStatus = z.infer<typeof AutomationStatusSchema>;

/** A run's position in the sequence. */
/** goal: stopped early because the contact met the sequence's goal. */
export const RunStatusSchema = z.enum(["waiting", "running", "done", "exited", "goal"]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

/* -------------------------------------------------------------------------- */
/* Templates                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The starting points offered on the empty state. Each is a flow a
 * brokerage actually runs, pre-wired against real triggers — the point
 * being that someone who has never built an automation should be able
 * to pick one, read it, and turn it on.
 */
export const TEMPLATE_CATEGORIES = [
  "Anniversary",
  "Reminder",
  "Re-engagement",
  "Welcome",
] as const;

export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export interface AutomationTemplate {
  id: string;
  name: string;
  description: string;
  category: TemplateCategory;
  /** Lucide icon name, resolved in the UI. */
  icon: string;
  /** Rough volume, so a broker can judge before turning it on. */
  volume?: string;
  /** One of the few worth turning on first: shown as "Start here". */
  recommended?: boolean;
  flow: AutomationFlow;
}

/** A send node built from the standard shape, to keep the library terse. */
function send(args: {
  id: string;
  label: string;
  subject: string;
  lines: string[];
  next: string | null;
}): AutomationNode {
  return {
    id: args.id,
    kind: "send",
    label: args.label,
    subject: args.subject,
    body: args.lines.join("\n"),
    next: args.next,
  };
}

export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  {
    id: "annual-review",
    recommended: true,
    name: "12-month settlement anniversary",
    description:
      "Annual review, then one follow-up if it goes unopened.",
    category: "Anniversary",
    icon: "calendar-check",
    volume: "About 17 loans a month",
    flow: {
      trigger: { kind: "settlement-anniversary", months: 12 },
      entryNodeId: "send-review",
      nodes: [
        {
          id: "send-review",
          kind: "send",
          label: "Annual review",
          subject: "{{first_name}}, your loan turns one this month",
          body: [
            "Hi {{first_name}},",
            "",
            "Your {{lender}} loan settled a year ago this month. Over a year, the rate lenders give existing customers often drifts above what they offer new ones, so it's a good moment to check yours.",
            "",
            "A 15-minute review covers:",
            "- whether your rate is still competitive, and what a better one would save on {{current_balance}}",
            "- whether your repayments, offset and loan structure still suit you",
            "- anything that's changed this year, like income, plans or a renovation",
            "",
            "If your rate is still sharp, I'll tell you and you're done.",
            "",
            "[Book a 15-minute review]({{booking_url}}) {button}",
          ].join("\n"),
          next: "wait-5",
        },
        { id: "wait-5", kind: "delay", days: 5, next: "opened?" },
        {
          id: "opened?",
          kind: "condition",
          check: "opened",
          withinDays: 5,
          nextYes: "exit-opened",
          nextNo: "send-followup",
        },
        {
          id: "send-followup",
          kind: "send",
          label: "Annual review, follow-up",
          subject: "{{first_name}}, still worth a look",
          body: [
            "Hi {{first_name}},",
            "",
            "A quick follow-up on your {{lender}} loan turning one. If now isn't a good time, no need to reply and I'll leave it there.",
            "",
            "If you'd like me to check your rate, it takes 15 minutes:",
            "",
            "[Book a 15-minute review]({{booking_url}}) {button}",
          ].join("\n"),
          next: "exit-unopened",
        },
        {
          id: "exit-opened",
          kind: "exit",
          note: "Opened, nothing further. The broker picks it up from the pipeline instead.",
        },
        { id: "exit-unopened", kind: "exit", note: "Followed up once." },
      ],
    },
  },
  {
    id: "preapproval-cold",
    recommended: true,
    name: "Pre-approval going cold at 60 days",
    description:
      "One note from the owning broker while the approval still has time on it.",
    category: "Reminder",
    icon: "hourglass",
    volume: "A handful a month",
    flow: {
      trigger: { kind: "pipeline-stage", stageId: "pre-approval", afterDays: 60 },
      entryNodeId: "send-nudge",
      nodes: [
        {
          id: "send-nudge",
          kind: "send",
          label: "Pre-approval nudge",
          subject: "{{first_name}}, your pre-approval still has time on it",
          body: [
            "Hi {{first_name}},",
            "",
            "Your pre-approval is about two months old. It's still current, but pre-approvals expire, usually after three to six months depending on the lender, so it's worth knowing where you stand before you find the place.",
            "",
            "If you're still looking, there's nothing to do yet. If something has changed, like your budget, your income or where you're looking, tell me and I'll check the approval still fits.",
            "",
            "[Book a time to talk it through]({{booking_url}}) {button}",
          ].join("\n"),
          next: "exit-nudged",
        },
        { id: "exit-nudged", kind: "exit", note: "Nudged once." },
      ],
    },
  },
  {
    id: "settling-in",
    recommended: true,
    name: "Three months after settlement",
    description:
      "Checks the first repayments landed and the offset is set up properly.",
    category: "Anniversary",
    icon: "house",
    volume: "About 17 loans a month",
    flow: {
      trigger: { kind: "settlement-anniversary", months: 3 },
      entryNodeId: "send-settling",
      nodes: [
        send({
          id: "send-settling",
          label: "Settling in",
          subject: "{{first_name}}, how are the first repayments sitting?",
          lines: [
            "Hi {{first_name}},",
            "",
            "Your {{lender}} loan has been running about three months, which is usually when the first repayments have gone through and any wrinkles have shown up.",
            "",
            "Two things worth checking:",
            "- the repayment amount and date suit your pay cycle",
            "- your offset account is actually linked, if you have one",
            "",
            "If either needs sorting, reply and I'll take care of it. If everything's fine, no need to reply.",
          ],
          next: "exit-settling",
        }),
        { id: "exit-settling", kind: "exit", note: "Checked in once." },
      ],
    },
  },
  {
    id: "two-year-repricing",
    name: "Two years since settlement",
    description:
      "A repricing conversation before the loyalty tax gets expensive.",
    category: "Anniversary",
    icon: "trending-up",
    volume: "About 12 loans a month",
    flow: {
      trigger: { kind: "settlement-anniversary", months: 24 },
      entryNodeId: "send-repricing",
      nodes: [
        send({
          id: "send-repricing",
          label: "Two-year repricing",
          subject: "{{first_name}}, two years on — worth repricing?",
          lines: [
            "Hi {{first_name}},",
            "",
            "Your {{lender}} loan has been running two years. Lenders price new business better than existing business, so this is the point where a loan quietly drifts off the pace.",
            "",
            "I can ask {{lender}} to reprice, and if they will not move, look at what else is available on {{current_balance}}.",
            "",
            "[Book a 15-minute review]({{booking_url}}) {button}",
          ],
          next: "wait-repricing",
        }),
        { id: "wait-repricing", kind: "delay", days: 6, next: "repricing-opened?" },
        {
          id: "repricing-opened?",
          kind: "condition",
          check: "opened",
          withinDays: 6,
          nextYes: "exit-repricing-read",
          nextNo: "send-repricing-followup",
        },
        send({
          id: "send-repricing-followup",
          label: "Repricing follow-up",
          subject: "{{first_name}}, one line on your rate",
          lines: [
            "Hi {{first_name}},",
            "",
            "Short version of my last note: two years in, your rate is probably no longer the one {{lender}} gives new customers. It costs nothing to ask them.",
            "",
            "Say the word and I will make the call.",
          ],
          next: "exit-repricing-followed",
        }),
        { id: "exit-repricing-read", kind: "exit", note: "Opened, broker picks it up." },
        { id: "exit-repricing-followed", kind: "exit", note: "Followed up once." },
      ],
    },
  },
  {
    id: "lodged-reassurance",
    name: "Two weeks at lodged with no news",
    description:
      "Says what is happening before the customer has to ask.",
    category: "Reminder",
    icon: "clock",
    volume: "Depends on lender turnaround",
    flow: {
      trigger: { kind: "pipeline-stage", stageId: "lodged", afterDays: 14 },
      entryNodeId: "send-lodged",
      nodes: [
        send({
          id: "send-lodged",
          label: "Still with the lender",
          subject: "{{first_name}}, where your application is up to",
          lines: [
            "Hi {{first_name}},",
            "",
            "Your application is still with {{lender}}. Nothing has gone wrong — assessment queues run long at the moment, and no news at this stage is ordinary.",
            "",
            "I am watching it and will call the moment there is a decision. You do not need to do anything.",
          ],
          next: "exit-lodged",
        }),
        { id: "exit-lodged", kind: "exit", note: "Reassured once." },
      ],
    },
  },
  {
    id: "settled-welcome",
    name: "Welcome, just after settlement",
    description:
      "Thanks them, sets out what happens next, and asks for a review.",
    category: "Welcome",
    icon: "party-popper",
    volume: "Every new settlement",
    flow: {
      trigger: { kind: "pipeline-stage", stageId: "settled", afterDays: 2 },
      entryNodeId: "send-welcome",
      nodes: [
        send({
          id: "send-welcome",
          label: "Welcome",
          subject: "{{first_name}}, you are settled",
          lines: [
            "Hi {{first_name}},",
            "",
            "Your loan with {{lender}} has settled. Congratulations — the hard part is behind you.",
            "",
            "What happens from here:",
            "- your first repayment comes out on the date {{lender}} confirmed",
            "- I will check in at three months to make sure it is all sitting right",
            "- if anything looks wrong before then, call me, not the lender",
          ],
          next: "exit-welcome",
        }),
        { id: "exit-welcome", kind: "exit", note: "Welcomed." },
      ],
    },
  },
  {
    id: "discharged-winback",
    name: "Refinanced away, six months on",
    description:
      "One honest note to a customer who left. Some come back.",
    category: "Re-engagement",
    icon: "undo-2",
    volume: "A few a month",
    flow: {
      trigger: { kind: "settlement-anniversary", months: 30 },
      entryNodeId: "send-winback",
      nodes: [
        send({
          id: "send-winback",
          label: "Win-back",
          subject: "{{first_name}}, no pitch, just a question",
          lines: [
            "Hi {{first_name}},",
            "",
            "I noticed your loan moved on from us a while back. That is completely fine — I am not writing to talk you out of it.",
            "",
            "If the new lender has since drifted on rate, or your circumstances have changed, I am happy to look at it with no expectation either way.",
          ],
          next: "exit-winback",
        }),
        { id: "exit-winback", kind: "exit", note: "Asked once, left alone after." },
      ],
    },
  },

  /* ---- The three below are started by the newer triggers ---- */

  {
    id: "new-enquiry-welcome",
    name: "Welcome a new enquiry",
    description:
      "Answers a form enquiry straight away, then follows up once if nobody replies.",
    category: "Welcome",
    icon: "hand-heart",
    volume: "One per enquiry",
    flow: {
      /* Left blank deliberately: which form starts this is the one
         thing the broker has to choose, and validateFlow refuses to
         let it go live until they have. */
      trigger: { kind: "form-submission", formId: "" },
      entryNodeId: "send-welcome",
      nodes: [
        send({
          id: "send-welcome",
          label: "Thanks for getting in touch",
          subject: "Thanks {{first_name}} — here is what happens next",
          lines: [
            "Hi {{first_name}},",
            "",
            "Thanks for getting in touch. Your enquiry has come through and one of us will call you within one business day.",
            "",
            "Before that call it helps to have a rough idea of two things: what you are hoping to borrow, and when you would like to settle. No documents needed yet.",
          ],
          next: "wait-3",
        }),
        { id: "wait-3", kind: "delay", label: "Wait 3 days", days: 3, next: "opened" },
        {
          id: "opened",
          kind: "condition",
          label: "Opened it?",
          check: "opened",
          withinDays: 3,
          nextYes: "exit-welcome",
          nextNo: "send-nudge",
        },
        send({
          id: "send-nudge",
          label: "One nudge",
          subject: "{{first_name}}, did this reach you?",
          lines: [
            "Hi {{first_name}},",
            "",
            "I wrote a few days ago about your enquiry and have not heard back — which usually means it landed somewhere it should not have.",
            "",
            "If you are still looking, replying to this is enough and I will call you.",
          ],
          next: "exit-welcome",
        }),
        { id: "exit-welcome", kind: "exit", note: "Handed to the broker from here." },
      ],
    },
  },

  {
    id: "tagged-followup",
    name: "Follow up a tagged contact",
    description:
      "Writes to anyone you tag, so labelling a client is the whole of the work.",
    category: "Reminder",
    icon: "tag",
    volume: "Depends how you tag",
    flow: {
      /* Same as the form above — the tag is the broker's to pick. */
      trigger: { kind: "tag-added", tag: "" },
      entryNodeId: "send-tagged",
      nodes: [
        send({
          id: "send-tagged",
          label: "Reach out",
          subject: "{{first_name}}, worth a quick look at your loan",
          lines: [
            "Hi {{first_name}},",
            "",
            "Your {{lender}} loan has come up on my list for a review. Nothing is wrong — it is the sort of check worth doing once a year.",
            "",
            "If you would like me to run the numbers, reply and I will come back with where it sits.",
          ],
          next: "exit-tagged",
        }),
        { id: "exit-tagged", kind: "exit", note: "One email per tag." },
      ],
    },
  },

  {
    id: "fixed-rate-ending",
    name: "Fixed rate ending",
    description:
      "Three months out, before the lender's revert rate kicks in, with one follow-up.",
    category: "Reminder",
    icon: "calendar-check",
    volume: "Set the date on each client under Subscribers",
    flow: {
      trigger: { kind: "date", fieldId: "fixed-rate-expiry", days: 90, when: "before" },
      entryNodeId: "send-fixed",
      nodes: [
        send({
          id: "send-fixed",
          label: "Fixed rate ending",
          subject: "{{first_name}}, your fixed rate ends on {{key_date}}",
          lines: [
            "Hi {{first_name}},",
            "",
            "Your fixed rate ends on {{key_date}}. When it does, the loan rolls onto the lender's revert rate, which is usually well above what they offer new customers.",
            "",
            "Three months out is the right time to look: there's room to refix, reprice or move without rushing.",
            "",
            "[Book a 15-minute call]({{booking_url}}) {button}",
          ],
          next: "wait-fixed",
        }),
        { id: "wait-fixed", kind: "delay", days: 21, next: "fixed-opened?" },
        {
          id: "fixed-opened?",
          kind: "condition",
          check: "clicked",
          withinDays: 21,
          nextYes: "exit-fixed-booked",
          nextNo: "send-fixed-followup",
        },
        send({
          id: "send-fixed-followup",
          label: "Fixed rate follow-up",
          subject: "{{first_name}}, about {{key_date}}",
          lines: [
            "Hi {{first_name}},",
            "",
            "A quick follow-up on your fixed rate ending {{key_date}}. Reply with a time that suits and I'll have the options ready.",
          ],
          next: "exit-fixed-followed",
        }),
        { id: "exit-fixed-booked", kind: "exit", note: "Clicked through; broker picks it up." },
        { id: "exit-fixed-followed", kind: "exit", note: "Followed up once." },
      ],
    },
  },

  {
    id: "equity-milestone",
    name: "A quarter of the loan paid off",
    description:
      "Marks the milestone, and asks a different question of a large loan than a small one.",
    category: "Anniversary",
    icon: "trending-up",
    volume: "A handful a month",
    flow: {
      trigger: { kind: "equity-milestone", percentPaidDown: 25 },
      entryNodeId: "send-milestone",
      nodes: [
        send({
          id: "send-milestone",
          label: "Milestone",
          subject: "{{first_name}}, you have paid off a quarter of your loan",
          lines: [
            "Hi {{first_name}},",
            "",
            "Your {{lender}} loan has passed a quarter paid down. That is worth knowing about, because it changes two things: what the loan costs you, and what it could be used for.",
            "",
            "Happy to walk through either.",
          ],
          next: "big-loan",
        }),
        {
          /* A condition about the contact, not the email. This is the
             shape of every branch that asks something the book already
             knows — and it needs no waiting window, because the answer
             cannot change while we sit here. */
          id: "big-loan",
          kind: "condition",
          condition: { kind: "balance", min: 600_000 },
          nextYes: "send-structure",
          nextNo: "exit-milestone",
        },
        send({
          id: "send-structure",
          label: "Structure conversation",
          subject: "{{first_name}}, one thing worth checking at this size",
          lines: [
            "Hi {{first_name}},",
            "",
            "On a loan this size, a quarter paid down is usually the point where the structure is worth a second look — offset, splits, and whether the rate you are on is still the one you would be offered today.",
            "",
            "Half an hour would cover it.",
          ],
          next: "exit-milestone",
        }),
        { id: "exit-milestone", kind: "exit", note: "Marked once per loan." },
      ],
    },
  },

  {
    id: "settlement-survey",
    name: "Ask how it went",
    description:
      "Sends the recommend question a fortnight after settlement, and nudges once.",
    category: "Anniversary",
    icon: "message-square-quote",
    volume: "Every settlement",
    flow: {
      /* Two weeks, not two days: soon enough that the detail is fresh,
         late enough that the relief of settling is not doing the
         answering for them. */
      trigger: { kind: "settlement-anniversary", months: 1 },
      entryNodeId: "ask",
      nodes: [
        {
          id: "ask",
          kind: "survey",
          label: "How did we do?",
          /* Blank on purpose, like the form and tag templates — which
             survey this asks is the broker's to choose, and
             validateFlow refuses to let it go live until they have. */
          surveyId: "",
          subject: "{{first_name}}, how did we do?",
          body: [
            "Hi {{first_name}},",
            "",
            "Now your loan has settled I would like to know how the whole thing felt from your side — the good and the parts that were not.",
            "",
            "Two questions, about a minute:",
            "",
            "{{survey_link}}",
            "",
            "It comes straight to me.",
          ].join("\n"),
          next: "wait-7",
        },
        { id: "wait-7", kind: "delay", label: "Wait a week", days: 7, next: "opened" },
        {
          id: "opened",
          kind: "condition",
          label: "Opened it?",
          check: "opened",
          withinDays: 7,
          nextYes: "exit-survey",
          nextNo: "nudge",
        },
        {
          id: "nudge",
          kind: "survey",
          label: "One nudge",
          surveyId: "",
          subject: "{{first_name}}, one minute?",
          body: [
            "Hi {{first_name}},",
            "",
            "I wrote last week asking how your loan went. If it got buried, here it is again — two questions, and it genuinely does get read.",
            "",
            "{{survey_link}}",
            "",
            "If you would rather not, that is completely fine and I will leave it there.",
          ].join("\n"),
          next: "exit-survey",
        },
        { id: "exit-survey", kind: "exit", note: "Asked twice, then left alone." },
      ],
    },
  },
];

/** Blank flow for someone starting from an empty canvas. */
export function emptyFlow(): AutomationFlow {
  return {
    trigger: { kind: "settlement-anniversary", months: 12 },
    entryNodeId: "exit-1",
    nodes: [{ id: "exit-1", kind: "exit", note: "Nothing yet." }],
  };
}
