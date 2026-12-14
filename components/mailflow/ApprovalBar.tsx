"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { approveCampaignAction, returnCampaignAction } from "@/app/(mailflow)/marketing/campaigns/actions";
import {
  approveAutomationAction,
  returnAutomationAction,
} from "@/app/(mailflow)/marketing/automations/actions";

/**
 * Shown to an admin above a campaign or sequence that someone given
 * Mailflow on its own has asked them to approve. Approve sends it (or
 * turns the sequence on); Send back asks for a note, which the
 * requester sees and is emailed.
 */
export function ApprovalBar({
  kind,
  id,
  requesterName,
  requestedAt,
  detail,
}: {
  kind: "campaign" | "sequence";
  id: string;
  requesterName: string;
  requestedAt: string;
  /** e.g. "It goes to 42 of Nathan's clients as soon as you approve it." */
  detail: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [returning, setReturning] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  function approve() {
    setError(null);
    startTransition(async () => {
      const r = kind === "campaign" ? await approveCampaignAction(id) : await approveAutomationAction(id);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  function sendBack() {
    setError(null);
    startTransition(async () => {
      const r =
        kind === "campaign" ? await returnCampaignAction(id, note) : await returnAutomationAction(id, note);
      if (r.ok) {
        setReturning(false);
        router.refresh();
      } else setError(r.error);
    });
  }

  return (
    <section
      aria-label="Waiting for your approval"
      className="mb-4 rounded-[10px] border px-4 py-3"
      style={{ backgroundColor: "#fbf3e4", borderColor: "#e5d3ab" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold" style={{ color: "#6b4f12" }}>
            {requesterName} asked you to approve this {kind}
          </p>
          <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "#6b4f12" }}>
            Asked {requestedAt}. {detail} Read it below first.
          </p>
        </div>
        {!returning && (
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => setReturning(true)}
              className="mf-quiet h-[32px] rounded-md border border-hairline bg-surface px-3 text-[12px] font-semibold text-ink-soft hover:bg-paper-warm disabled:opacity-60"
            >
              Send back
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={approve}
              className="mf-quiet h-[32px] rounded-md px-3.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: "#161461" }}
            >
              {pending ? "Working…" : kind === "campaign" ? "Approve and send" : "Approve and turn on"}
            </button>
          </div>
        )}
      </div>
      {returning && (
        <div className="mt-3">
          <label className="block text-[11.5px] font-semibold" style={{ color: "#6b4f12" }}>
            What needs changing? {requesterName.split(" ")[0]} sees this and gets it by email.
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={1000}
              className="mt-1 w-full rounded-md border border-hairline bg-surface px-2.5 py-2 text-[12.5px] font-normal text-ink"
            />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={pending || !note.trim()}
              onClick={sendBack}
              className="mf-quiet h-[32px] rounded-md px-3.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: "#161461" }}
            >
              {pending ? "Sending…" : "Send it back"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setReturning(false)}
              className="mf-quiet h-[32px] rounded-md border border-hairline bg-surface px-3 text-[12px] font-semibold text-ink-soft hover:bg-paper-warm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[11.5px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** For the requester: waiting, or sent back with a note. */
export function ApprovalNotice({
  status,
  note,
  requestedAt,
  onWithdraw,
  pending,
}: {
  status: "pending" | "returned";
  note?: string | null;
  requestedAt?: string;
  onWithdraw?: () => void;
  pending?: boolean;
}) {
  if (status === "returned") {
    return (
      <div className="rounded-md border px-3 py-2 text-[11.5px] leading-relaxed" style={{ backgroundColor: "#fbf0ef", borderColor: "#eccfcd", color: "#8a3733" }}>
        <span className="font-semibold">Sent back.</span> {note ? `“${note}”` : ""} Make the changes, then ask again.
      </div>
    );
  }
  return (
    <div className="rounded-md border px-3 py-2.5 text-[11.5px] leading-relaxed" style={{ backgroundColor: "#fbf3e4", borderColor: "#e5d3ab", color: "#6b4f12" }}>
      <span className="font-semibold">Waiting for approval</span>
      {requestedAt ? ` since ${requestedAt}` : ""}. Nothing goes to clients until an admin approves it.
      {onWithdraw && (
        <button
          type="button"
          onClick={onWithdraw}
          disabled={pending}
          className="mf-quiet ml-1 font-semibold underline underline-offset-2 disabled:opacity-60"
        >
          Withdraw to make changes
        </button>
      )}
    </div>
  );
}

/** A small tag beside a status in a list. */
export function ApprovalTag({ status }: { status: string | null | undefined }) {
  if (status !== "pending" && status !== "returned") return null;
  return (
    <span
      className="ml-1.5 inline-block rounded-full px-1.5 py-px text-[10.5px] font-semibold"
      style={
        status === "pending"
          ? { backgroundColor: "#fbf3e4", color: "#6b4f12" }
          : { backgroundColor: "#fbf0ef", color: "#8a3733" }
      }
    >
      {status === "pending" ? "Waiting for approval" : "Sent back"}
    </span>
  );
}
