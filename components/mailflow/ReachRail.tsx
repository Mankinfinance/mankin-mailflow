"use client";

import { ApprovalNotice } from "./ApprovalBar";
import { NameChecksLink } from "./NameChecks";
import * as React from "react";
import { CalendarClock, Lock, LoaderCircle } from "lucide-react";
import type { AudiencePreview } from "@/app/(mailflow)/marketing/campaigns/actions";
import { formatHour, type SendWindow } from "@/lib/campaigns/engagement";

/**
 * "This reaches" — the rail that makes the consequence of sending
 * unavoidable.
 *
 * Two things carry that. The arithmetic is shown rather than summarised:
 * matched, minus the do-not-market list, minus no-email, minus
 * already-counted. And the primary button names the count, so the last
 * thing read before sending is the number of people it goes to.
 *
 * The count recomputes constantly while someone is thinking, so the
 * loading state is designed rather than defaulted: the previous figure
 * stays legible under a shimmer, nothing collapses and nothing jumps.
 */

export interface ReachRailProps {
  preview: AudiencePreview | null;
  recounting: boolean;
  /** Merge-field problems that hold the send. */
  blockedBy: string[];
  scheduledFor: string;
  onScheduledForChange: (value: string) => void;
  /** The hour this list clicks most, from every click ever recorded.
   *  Null when there have not been enough to say. */
  bestHour: SendWindow | null;
  onSaveDraft: () => void;
  onSendTest: () => void;
  /** The team, for "Send a test to the team". */
  team?: Array<{ id: string; name: string }>;
  onSendTestTo?: (teamIds: string[]) => void;
  onSaveAsTemplate: () => void;
  onSend: () => void;
  pending: boolean;
  status: { tone: "ok" | "error"; text: string } | null;
  /** Set for someone given Mailflow on its own: Send asks an admin. */
  approval?: {
    status: "pending" | "returned" | null;
    note?: string | null;
    requestedAt?: string;
    onWithdraw: () => void;
  };
}

export function ReachRail({
  preview,
  recounting,
  blockedBy,
  scheduledFor,
  onScheduledForChange,
  bestHour,
  onSaveDraft,
  onSendTest,
  team = [],
  onSendTestTo,
  onSaveAsTemplate,
  onSend,
  pending,
  status,
  approval,
}: ReachRailProps) {
  const count = preview?.count ?? 0;
  const [teamOpen, setTeamOpen] = React.useState(false);
  const blocked = blockedBy.length > 0;
  const empty = count === 0;

  return (
    <div className="flex w-full flex-col gap-3.5 self-start lg:sticky lg:top-3.5 lg:w-[320px] lg:shrink-0">
      {/* ── Card 1: the count and its arithmetic ── */}
      <section
        className="overflow-hidden rounded-[14px] border border-black/[0.06] bg-surface"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <div
          className="px-3.5 py-3"
          style={{ backgroundColor: "#f7f9ff" }}
        >
          <div className="flex items-center justify-between">
            <span
              className="text-[10.5px] font-bold uppercase text-brand"
              style={{ letterSpacing: "0.12em" }}
            >
              This reaches
            </span>
            {recounting && (
              <span className="flex items-center gap-1 text-[10.5px] text-ink-mute">
                <LoaderCircle size={11} strokeWidth={2} className="animate-spin" />
                recounting
              </span>
            )}
          </div>

          {recounting && preview ? (
            <RecountingBody previousCount={count} />
          ) : (
            <>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span
                  className="text-[40px] leading-none tabular-nums"
                  style={{
                    fontFamily: "var(--font-display)",
                    fontWeight: 500,
                    color: empty ? "var(--color-ink-zero)" : "#0c034b",
                  }}
                >
                  {count}
                </span>
                <span className="text-[12.5px] text-ink-mute">
                  {count === 1 ? "person" : "people"}
                </span>
              </div>

              {preview && (
                <div
                  className="mt-2 text-[11px] text-ink-mute"
                  style={{ lineHeight: 1.65 }}
                >
                  <div>{preview.matched} matched the rules above</div>
                  {preview.suppressed > 0 && (
                    <div>− {preview.suppressed} on the do-not-market list</div>
                  )}
                  {preview.optedOut > 0 && (
                    <div>− {preview.optedOut} turned this topic off</div>
                  )}
                  {preview.droppedNoEmail > 0 && (
                    <div>− {preview.droppedNoEmail} with no email on file</div>
                  )}
                  {preview.droppedDuplicate > 0 && (
                    <div>
                      − {preview.droppedDuplicate} already counted from another
                      source
                    </div>
                  )}
                </div>
              )}
              {preview?.nameChecks && <NameChecksLink checks={preview.nameChecks} />}
            </>
          )}
        </div>

        {preview && preview.sample.length > 0 && (
          <div className="border-t border-hairline px-3.5 py-3">
            <div className="mb-1.5 flex items-baseline justify-between">
              <span
                className="text-[10.5px] font-bold uppercase text-ink-faint"
                style={{ letterSpacing: "0.12em" }}
              >
                Eight of them
              </span>
              <span className="text-[10.5px] text-ink-mute">
                of {count}
              </span>
            </div>
            <ul>
              {preview.sample.map((s) => (
                <li
                  key={s.email}
                  className="flex items-baseline justify-between gap-2 border-b py-1.5 last:border-0"
                  style={{ borderColor: "#f2f1ea" }}
                >
                  <span className="truncate text-[12px] font-semibold text-ink">
                    {s.name}
                  </span>
                  <span className="shrink-0 text-[10.5px] text-ink-mute">
                    {s.context || s.source}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* ── Card 2: send ── */}
      <section
        className="rounded-[14px] border border-black/[0.06] bg-surface px-3.5 py-3.5"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <label className="mb-1 block text-[11.5px] font-semibold text-ink-soft">
          Schedule for
          <span className="ml-1 font-normal text-ink-faint">optional</span>
        </label>
        <div className="relative mb-3">
          <CalendarClock
            size={13}
            strokeWidth={1.5}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-mute"
          />
          <input
            type="datetime-local"
            value={scheduledFor}
            onChange={(e) => onScheduledForChange(e.target.value)}
            className="mono h-[34px] w-full rounded-md border border-hairline bg-surface pl-7 pr-2 text-[12px] text-ink"
          />
        </div>

        {bestHour && (
          <p className="mb-3 -mt-1.5 text-[11px] leading-relaxed text-ink-mute">
            This list clicks most around{" "}
            <strong className="font-semibold text-ink-soft">
              {formatHour(bestHour.hour)}
            </strong>
            , across {bestHour.sampleSize} clicks.{" "}
            <button
              type="button"
              onClick={() => onScheduledForChange(nextOccurrence(bestHour.hour))}
              className="mf-quiet font-semibold text-brand underline underline-offset-2"
            >
              Use it
            </button>
          </p>
        )}

        <div className="mb-2.5 grid grid-cols-2 gap-2">
          <GhostButton onClick={onSaveDraft} disabled={pending}>
            Save draft
          </GhostButton>
          <GhostButton onClick={onSendTest} disabled={pending}>
            Send me a test
          </GhostButton>
          <GhostButton onClick={onSaveAsTemplate} disabled={pending}>
            Save as template
          </GhostButton>
          {onSendTestTo && team.length > 1 && (
            <GhostButton onClick={() => setTeamOpen((o) => !o)} disabled={pending}>
              Send test to team
            </GhostButton>
          )}
        </div>
        {onSendTestTo && team.length > 1 && teamOpen && (
          <TeamTest
            team={team}
            pending={pending}
            onSend={onSendTestTo}
            onClose={() => setTeamOpen(false)}
          />
        )}

        {approval?.status === "returned" && (
          <div className="mb-2.5">
            <ApprovalNotice status="returned" note={approval.note} />
          </div>
        )}
        {approval?.status === "pending" ? (
          <ApprovalNotice
            status="pending"
            requestedAt={approval.requestedAt}
            onWithdraw={approval.onWithdraw}
            pending={pending}
          />
        ) : (
          <SendButton
            count={count}
            blocked={blocked}
            empty={empty}
            scheduled={Boolean(scheduledFor)}
            pending={pending}
            onClick={onSend}
            ask={Boolean(approval)}
          />
        )}

        {blocked && (
          <p className="mt-2 flex items-start gap-1.5 text-[11px] text-danger">
            <Lock size={12} strokeWidth={1.5} className="mt-px shrink-0" />
            Held until the unknown merge field is corrected
          </p>
        )}
        {!blocked && empty && (
          <p className="mt-2 text-[11px] text-ink-mute">
            No one matches these rules yet. Widen a condition above.
          </p>
        )}
        {status && (
          <p
            className={`mt-2 text-[11.5px] font-semibold ${
              status.tone === "ok" ? "text-ok" : "text-danger"
            }`}
          >
            {status.text}
          </p>
        )}

        <p className="mt-3 border-t border-hairline pt-2.5 text-[10.5px] leading-relaxed text-ink-faint">
          Sending writes the audience rules, the sender and the recipient count
          to the audit log.
        </p>
      </section>
    </div>
  );
}

/** The previous figure stays readable while the new one is computed. */
function RecountingBody({ previousCount }: { previousCount: number }) {
  return (
    <>
      <div className="mt-1.5 h-[34px] w-[118px] rounded-[5px] mf-shimmer" />
      <div className="mt-2.5 space-y-1.5">
        <div className="h-2 w-[180px] rounded-full mf-shimmer" />
        <div className="h-2 w-[150px] rounded-full mf-shimmer" />
        <div className="h-2 w-[164px] rounded-full mf-shimmer" />
      </div>
      <p className="mt-2.5 text-[11px] text-ink-mute">
        Last count {previousCount}, a moment ago
      </p>
    </>
  );
}

function GhostButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="mf-quiet h-[34px] rounded-md border border-hairline bg-surface text-[12px] font-semibold text-ink-soft transition-colors hover:bg-paper-warm disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/**
 * Weighted to its consequence, and it names the count. The two disabled
 * variants are visually distinct from each other: a held send (something
 * to fix) reads differently from an empty audience (something to widen).
 */
function SendButton({
  count,
  blocked,
  empty,
  scheduled,
  pending,
  onClick,
  ask = false,
}: {
  count: number;
  blocked: boolean;
  empty: boolean;
  scheduled: boolean;
  pending: boolean;
  onClick: () => void;
  /** Ask an admin to approve instead of sending. */
  ask?: boolean;
}) {
  const disabled = blocked || empty || pending;

  const style = blocked
    ? { backgroundColor: "#e0ddd5", color: "#9a9791" }
    : empty
      ? { backgroundColor: "#eceae4", color: "#a5a8b0" }
      : undefined;

  const label = ask
    ? empty
      ? "Ask for approval"
      : `Ask for approval · ${count} ${count === 1 ? "person" : "people"}`
    : empty
    ? "Send campaign"
    : scheduled
      ? `Schedule for ${count} ${count === 1 ? "person" : "people"}`
      : `Send to ${count} ${count === 1 ? "person" : "people"}`;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={style}
      className={`mf-quiet h-11 w-full rounded-xl text-[13.5px] font-bold transition-colors ${style ? "" : "mf-btn-gold"}`}
    >
      {pending ? "Working…" : label}
    </button>
  );
}

/**
 * The next time it is `hour` o'clock, as a datetime-local value.
 *
 * Computed in the browser's own zone rather than converted into
 * Australia/Sydney, because a datetime-local input is read back in the
 * browser's zone too — converting would show the broker a time an hour
 * or two from the one they asked for. The firm and its clients are in
 * one zone, so the two agree in practice.
 */
function nextOccurrence(hour: number): string {
  const at = new Date();
  at.setMinutes(0, 0, 0);
  if (at.getHours() >= hour) at.setDate(at.getDate() + 1);
  at.setHours(hour);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(hour)}:00`;
}

/**
 * Send the test to chosen people on the team before anyone else sees
 * it. Team mailboxes only; their copy says "[Test]" in the subject.
 */
function TeamTest({
  team,
  pending,
  onSend,
  onClose,
}: {
  team: Array<{ id: string; name: string }>;
  pending: boolean;
  onSend: (teamIds: string[]) => void;
  onClose: () => void;
}) {
  /* Everyone to start with; untick anyone who shouldn't get it. */
  const [picked, setPicked] = React.useState<string[]>(() => team.map((t) => t.id));
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <div className="mb-2.5 rounded-md border border-hairline bg-paper px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11.5px] font-semibold text-ink-soft">Send a test to</span>
        <button
          type="button"
          onClick={() => setPicked(picked.length === team.length ? [] : team.map((t) => t.id))}
          className="mf-quiet text-[11px] font-semibold text-brand"
        >
          {picked.length === team.length ? "Clear" : "Everyone"}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-2 gap-y-1">
        {team.map((t) => (
          <label key={t.id} className="flex cursor-pointer items-center gap-1.5 text-[12px] text-ink">
            <input
              type="checkbox"
              checked={picked.includes(t.id)}
              onChange={() => toggle(t.id)}
              className="h-3.5 w-3.5 accent-[#161461]"
            />
            <span className="truncate">{t.name}</span>
          </label>
        ))}
      </div>
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-mute">
        Only these team mailboxes get it, with &ldquo;[Test]&rdquo; in the subject. No client sees it.
      </p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={pending || picked.length === 0}
          onClick={() => onSend(picked)}
          className="mf-quiet h-[30px] flex-1 rounded-md px-3 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
          style={{ backgroundColor: "#161461" }}
        >
          {pending ? "Sending…" : `Send test to ${picked.length || ""} ${picked.length === 1 ? "person" : "people"}`.replace("  ", " ")}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="mf-quiet h-[30px] rounded-md border border-hairline bg-surface px-2.5 text-[12px] font-semibold text-ink-soft"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
