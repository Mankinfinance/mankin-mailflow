"use client";

import * as React from "react";
import { registerPendingSave } from "@/lib/mailflow/pending-save";
import { useRouter } from "next/navigation";
import { Info } from "lucide-react";
import {
  previewAudienceAction,
  saveCampaignAction,
  saveSegmentAction,
  sendTestAction,
  startCampaignAction,
  withdrawCampaignApprovalAction,
  type AudiencePreview,
} from "@/app/(mailflow)/marketing/campaigns/actions";
import { saveCampaignAsTemplateAction } from "@/app/(mailflow)/marketing/templates/actions";
import { MERGE_FIELDS } from "@/lib/campaigns/audience";
import { checkContent, contentVerdict } from "@/lib/campaigns/spam-check";
import type { AudienceFilter } from "@/lib/campaigns/types";
import type { SendWindow } from "@/lib/campaigns/engagement";
import { AudienceSentence } from "./AudienceSentence";
import type { SignatureSettings } from "@/lib/mailflow/settings";
import { MessagePanel, PanelShell } from "./MessagePanel";
import type { FooterKind } from "@/lib/campaigns/merge";
import { ReachRail } from "./ReachRail";

/**
 * Screen 4 — compose the message, compose the audience, understand the
 * consequence, send.
 *
 * The three panels are numbered because they are a sequence, not a set:
 * what it says, who it goes to, what we measure. The rail stays with you
 * through all three.
 */

export interface MailflowEditorProps {
  campaign: {
    id: string;
    name: string;
    subject: string;
    preheader: string;
    subjectB: string;
    abTestPercent: number;
    body: string;
    fromBrokerId: string;
    audience: AudienceFilter;
    trackOpens: boolean;
    trackClicks: boolean;
    /** Topic id from Settings, or "" for none. */
    topicId: string;
    /** Who it's for, which decides the footer's consent line. */
    footer: FooterKind;
  };
  /** Pictures in the File manager, for the image block. */
  images?: Array<{ id: string; name: string; alt: string }>;
  /** Public address of the app, for uploaded images' links. */
  appUrl?: string;
  /** The topics in Settings, for the "what's it about" choice. */
  topics: Array<{ id: string; label: string }>;
  brokers: Array<{ id: string; name: string; short: string; initials: string }>;
  /** Senders who reach only their own clients (everyone but admins). */
  scopedSenders?: string[];
  /** Someone given Mailflow on its own: Send asks an admin to approve. */
  needsApproval?: boolean;
  /** Everyone on the team with a mailbox, for a test to the team. */
  team?: Array<{ id: string; name: string }>;
  approval?: { status: "pending" | "returned" | null; note: string | null; requestedAt: string | null };
  lenderCodes: string[];
  stages: Array<{ id: string; label: string }>;
  allTags: Array<{ tag: string; count: number }>;
  segments: Array<{
    id: string;
    name: string;
    description: string;
    filter: AudienceFilter;
  }>;
  sourceCounts: { settlements: number; deals: number; contacts: number };
  initialPreview: AudiencePreview | null;
  /** The hour the firm's contacts click most, shown beside the
   *  scheduler. Null when there is not enough to say. */
  bestHour: SendWindow | null;
  /** For the body preview. */
  signature?: SignatureSettings;
  postalAddress?: string;
}

export function MailflowEditor({
  campaign,
  brokers,
  scopedSenders = [],
  needsApproval = false,
  team = [],
  approval,
  lenderCodes,
  stages,
  allTags,
  segments,
  sourceCounts,
  initialPreview,
  bestHour,
  signature,
  postalAddress,
  topics,
  images = [],
  appUrl = "",
}: MailflowEditorProps) {
  const router = useRouter();
  const [draft, setDraft] = React.useState(campaign);
  const [preview, setPreview] = React.useState(initialPreview);
  const [recounting, setRecounting] = React.useState(false);
  const [scheduledFor, setScheduledFor] = React.useState("");
  const [status, setStatus] = React.useState<
    { tone: "ok" | "error"; text: string } | null
  >(null);
  const [pending, startTransition] = React.useTransition();

  const audience = draft.audience;
  const topicId = draft.topicId;
  const fromBrokerId = draft.fromBrokerId;
  const ownClientsOf = scopedSenders.includes(fromBrokerId)
    ? brokers.find((b) => b.id === fromBrokerId)?.name
    : undefined;

  function patch(next: Partial<typeof draft>) {
    setDraft((d) => ({ ...d, ...next }));
  }
  function patchAudience(next: Partial<AudienceFilter>) {
    setDraft((d) => ({ ...d, audience: { ...d.audience, ...next } }));
  }

  /* The count recomputes as the sentence changes. First run is skipped —
     the server already counted this filter for the initial paint. */
  const firstRun = React.useRef(true);
  React.useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setRecounting(true);
      const result = await previewAudienceAction(audience, topicId, fromBrokerId);
      if (cancelled) return;
      setRecounting(false);
      if (result.ok) setPreview(result.preview);
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [audience, topicId, fromBrokerId]);

  /* Deliverability check. Warns, never blocks — a false positive that
     stops a legitimate send costs more than a marginal subject line,
     and the broker is better placed than the checker to judge. */
  const contentIssues = React.useMemo(
    () => checkContent({ subject: draft.subject, body: draft.body }),
    [draft.subject, draft.body],
  );

  const unknownFields = React.useMemo(() => {
    const known = new Set<string>(MERGE_FIELDS);
    const found = new Set<string>();
    /* Subject B is checked too — a typo'd merge field there would
       reach half the test group and nobody would see it first. */
    for (const text of [draft.subject, draft.subjectB, draft.preheader, draft.body]) {
      for (const m of text.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)) {
        const name = m[1].toLowerCase();
        if (!known.has(name)) found.add(name);
      }
    }
    return [...found];
  }, [draft.subject, draft.subjectB, draft.preheader, draft.body]);

  /* Duplicate (in the page header) saves this first, so the copy has
     what's on screen. The ref keeps the latest save without
     re-registering on every keystroke. */
  const saveRef = React.useRef<() => Promise<boolean>>(async () => true);
  React.useEffect(() => registerPendingSave(() => saveRef.current()), []);

  async function save(): Promise<boolean> {
    const result = await saveCampaignAction({
      id: draft.id,
      name: draft.name,
      subject: draft.subject,
      preheader: draft.preheader,
      subjectB: draft.subjectB,
      abTestPercent: draft.abTestPercent,
      body: draft.body,
      fromBrokerId: draft.fromBrokerId,
      audience: draft.audience,
      trackOpens: draft.trackOpens,
      trackClicks: draft.trackClicks,
      topicId: draft.topicId,
      footer: draft.footer,
    });
    if (!result.ok) setStatus({ tone: "error", text: result.error });
    return result.ok;
  }

  // After each render, so the registered save always sees the latest draft.
  React.useEffect(() => {
    saveRef.current = save;
  });

  return (
    <div className="flex flex-col gap-5 lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-[18px]">
        <MessagePanel
          name={draft.name}
          subject={draft.subject}
          preheader={draft.preheader}
          body={draft.body}
          fromBrokerId={draft.fromBrokerId}
          subjectB={draft.subjectB}
          abTestPercent={draft.abTestPercent}
          audienceSize={preview?.count ?? 0}
          brokers={brokers}
          unknownFields={unknownFields}
          signature={signature}
          postalAddress={postalAddress}
          footer={draft.footer}
          images={images}
          appUrl={appUrl}
          onChange={patch}
        />

        <PanelShell index={2} label="Audience" note="Reads top to bottom as one instruction">
          <AudienceSentence
            value={audience}
            onChange={patchAudience}
            brokers={brokers}
            lenderCodes={lenderCodes}
            stages={stages}
            counts={sourceCounts}
            allTags={allTags}
            segments={segments}
            onReplace={(filter) => patch({ audience: filter })}
            ownClientsOf={ownClientsOf}
            onSaveSegment={() => {
              const name = window.prompt(
                "Save this audience as a segment. What should it be called?",
                "",
              );
              if (name === null) return;
              startTransition(async () => {
                setStatus(null);
                if (!(await save())) return;
                const result = await saveSegmentAction({
                  name,
                  description: "",
                  filter: draft.audience,
                });
                setStatus(
                  result.ok
                    ? { tone: "ok", text: "Segment saved." }
                    : { tone: "error", text: result.error },
                );
              });
            }}
          />
          {topics.length > 0 && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--color-hairline-softer)" }}>
              <label htmlFor="campaign-topic" className="text-[12px] font-semibold text-ink">
                What it&rsquo;s about
              </label>
              <select
                id="campaign-topic"
                value={draft.topicId}
                onChange={(e) => patch({ topicId: e.target.value })}
                className="h-[30px] rounded-md border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                <option value="">No topic: goes to everyone above</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-ink-mute">
                People who turned this topic off on their preferences page are left out.
              </span>
            </div>
          )}
        </PanelShell>

        <PanelShell
          index={3}
          label="Deliverability"
          note={
            contentVerdict(contentIssues) === "clean"
              ? "Nothing here would trip a filter"
              : undefined
          }
        >
          {contentIssues.length === 0 ? (
            <p className="text-[12px] text-ink-mute">
              Subject, body and links all read the way a filter expects. Every
              send carries a plain-text version, a one-click unsubscribe
              header and your signature automatically.
            </p>
          ) : (
            <ul className="space-y-2">
              {contentIssues.map((issue, i) => (
                <li
                  key={i}
                  className="rounded-md border px-3 py-2"
                  style={
                    issue.severity === "warn"
                      ? { backgroundColor: "#fbf0ef", borderColor: "#eccfcd" }
                      : {
                          backgroundColor: "var(--color-paper)",
                          borderColor: "var(--color-hairline)",
                        }
                  }
                >
                  <p
                    className="text-[12px] font-semibold"
                    style={{
                      color:
                        issue.severity === "warn"
                          ? "#8a3733"
                          : "var(--color-ink)",
                    }}
                  >
                    {issue.message}
                  </p>
                  <p
                    className="mt-0.5 text-[11.5px] leading-relaxed"
                    style={{
                      color:
                        issue.severity === "warn"
                          ? "#8a3733"
                          : "var(--color-ink-mute)",
                    }}
                  >
                    {issue.fix}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </PanelShell>

        <PanelShell index={4} label="Who it's for" note="Sets the line in the footer about why they're getting it">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Who this campaign is for">
            {([
              { id: "client", label: "Clients", sub: "Finance arranged or discussed with them" },
              { id: "partner", label: "Partners and BDMs", sub: "Referral partners, lenders and industry contacts" },
            ] as const).map((o) => {
              const on = draft.footer === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => patch({ footer: o.id })}
                  className="min-w-[220px] flex-1 rounded-lg border px-3 py-2.5 text-left transition-colors"
                  style={{
                    borderColor: on ? "var(--color-brand)" : "var(--color-hairline)",
                    backgroundColor: on ? "var(--color-brand-soft)" : "var(--color-paper)",
                  }}
                >
                  <span className="block text-[12.5px] font-semibold text-ink">{o.label}</span>
                  <span className="block text-[11px] text-ink-mute">{o.sub}</span>
                </button>
              );
            })}
          </div>
        </PanelShell>

        <PanelShell index={5} label="Tracking">
          <div className="flex flex-wrap items-start gap-4">
            <div className="w-[230px] shrink-0 space-y-2.5">
              <TrackToggle
                label="Track opens"
                checked={draft.trackOpens}
                onChange={(on) => patch({ trackOpens: on })}
              />
              <TrackToggle
                label="Track clicks"
                checked={draft.trackClicks}
                onChange={(on) => patch({ trackClicks: on })}
              />
            </div>
            <p
              className="flex min-w-0 flex-1 items-start gap-2 rounded-md border px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-mute"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-hairline)",
              }}
            >
              <Info size={13} strokeWidth={1.5} className="mt-px shrink-0" />
              Apple Mail pre-fetches images for most of our customers, so opens
              read high and cannot be taken literally. Clicks are the honest
              number, read them first.
            </p>
          </div>
        </PanelShell>
      </div>

      <ReachRail
        preview={preview}
        recounting={recounting}
        blockedBy={unknownFields}
        scheduledFor={scheduledFor}
        onScheduledForChange={setScheduledFor}
        bestHour={bestHour}
        pending={pending}
        status={status}
        onSaveDraft={() =>
          startTransition(async () => {
            setStatus(null);
            if (await save()) setStatus({ tone: "ok", text: "Saved." });
          })
        }
        onSendTest={() =>
          startTransition(async () => {
            setStatus(null);
            if (!(await save())) return;
            const result = await sendTestAction(draft.id);
            setStatus(
              result.ok
                ? { tone: "ok", text: `Test sent to ${result.to}.` }
                : { tone: "error", text: result.error },
            );
          })
        }
        team={team}
        onSendTestTo={(ids) =>
          startTransition(async () => {
            setStatus(null);
            if (!(await save())) return;
            const result = await sendTestAction(draft.id, ids);
            setStatus(
              result.ok
                ? { tone: "ok", text: `Test sent to ${result.to}.` }
                : { tone: "error", text: result.error },
            );
          })
        }
        onSaveAsTemplate={() => {
          const name = window.prompt(
            "Save this wording as a template. What should it be called?",
            draft.name,
          );
          if (name === null) return;
          startTransition(async () => {
            setStatus(null);
            if (!(await save())) return;
            const result = await saveCampaignAsTemplateAction({
              campaignId: draft.id,
              name,
              category: "Market update",
              description: "",
            });
            setStatus(
              result.ok
                ? {
                    tone: "ok",
                    text: "Saved to Templates. Set its category there.",
                  }
                : { tone: "error", text: result.error },
            );
          });
        }}
        onSend={() => {
          const count = preview?.count ?? 0;
          const when = scheduledFor
            ? `on ${new Date(scheduledFor).toLocaleString("en-AU")}`
            : "now";
          if (
            !window.confirm(
              needsApproval
                ? `Ask an admin to approve "${draft.name}" for ${count} ${count === 1 ? "person" : "people"} ${when}?`
                : `Send "${draft.name}" to ${count} ${count === 1 ? "person" : "people"} ${when}?`,
            )
          ) {
            return;
          }
          startTransition(async () => {
            setStatus(null);
            if (!(await save())) return;
            const result = await startCampaignAction({
              id: draft.id,
              scheduledFor: scheduledFor || null,
            });
            if (result.ok) {
              if (result.pendingApproval) {
                setStatus({ tone: "ok", text: "Sent to an admin to approve. You'll get an email when they do." });
              }
              router.refresh();
            } else setStatus({ tone: "error", text: result.error });
          });
        }}
        approval={
          needsApproval
            ? {
                status: approval?.status ?? null,
                note: approval?.note,
                requestedAt: approval?.requestedAt ?? undefined,
                onWithdraw: () =>
                  startTransition(async () => {
                    const r = await withdrawCampaignApprovalAction(draft.id);
                    if (r.ok) router.refresh();
                    else setStatus({ tone: "error", text: r.error });
                  }),
              }
            : undefined
        }
      />
    </div>
  );
}

function TrackToggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 text-[12.5px] text-ink-soft"
    >
      {label}
      <span
        className="mf-quiet relative h-[17px] w-[30px] shrink-0 rounded-full transition-colors"
        style={{ backgroundColor: checked ? "#161461" : "#d8dbe2" }}
      >
        <span
          className="mf-quiet absolute top-[2px] h-[13px] w-[13px] rounded-full bg-white transition-all"
          style={{ left: checked ? 15 : 2 }}
        />
      </span>
    </button>
  );
}
