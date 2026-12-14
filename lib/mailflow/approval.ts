import "server-only";
import { TEAM, teamMember } from "@/lib/team";
import { canAccessAdmin } from "@/lib/auth/permissions";
import { sendMimeViaGraph } from "@/lib/clients/outlook-mime";
import { portalBaseUrl } from "@/lib/portal-link";
import { auditLog } from "@/lib/audit";

/**
 * Approval emails. When someone given Mailflow on its own asks to send a
 * campaign or turn on a sequence, every admin is emailed from the
 * requester's own mailbox; when an admin decides, the requester is
 * emailed from the admin's. Internal mail only: nothing here reaches a
 * client. Never throws, because the request itself is already saved and
 * shows in Mailflow either way.
 */

export type ApprovalKind = "campaign" | "sequence";

function link(kind: ApprovalKind, id: string): string {
  const path = kind === "campaign" ? "campaigns" : "automations";
  return `${portalBaseUrl()}/marketing/${path}/${id}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A short internal email with one button. */
export function approvalEmail(args: {
  greeting: string;
  lines: string[];
  button: string;
  url: string;
  signOff: string;
}): { html: string; text: string } {
  const text = [args.greeting, "", ...args.lines, "", `${args.button}: ${args.url}`, "", args.signOff].join(
    "\n",
  );
  const font = "font-family:Arial,Helvetica,sans-serif;";
  const html = `<!doctype html><html lang="en-AU"><body style="margin:0;padding:24px 16px;background:#f7f4ee;">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px;${font}color:#22253a;font-size:15px;line-height:1.55;">
<p style="margin:0 0 14px;">${escapeHtml(args.greeting)}</p>
${args.lines.map((l) => `<p style="margin:0 0 14px;">${escapeHtml(l)}</p>`).join("\n")}
<p style="margin:20px 0;"><a href="${escapeHtml(args.url)}" style="display:inline-block;background:#161461;color:#ffffff;text-decoration:none;font-weight:bold;padding:11px 18px;border-radius:8px;">${escapeHtml(args.button)}</a></p>
<p style="margin:0;color:#5f636e;font-size:13px;">${escapeHtml(args.signOff)}</p>
</div></body></html>`;
  return { html, text };
}

async function send(args: {
  fromId: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  audit: Record<string, unknown>;
}): Promise<void> {
  const from = teamMember(args.fromId);
  try {
    await sendMimeViaGraph({
      fromEmail: from.email,
      fromName: from.name,
      to: args.to,
      subject: args.subject,
      html: args.html,
      text: args.text,
    });
  } catch (err) {
    console.error("[approval] email failed", err);
    await auditLog({
      actor: { type: "system" },
      action: "approval.email-failed",
      meta: { ...args.audit, to: args.to, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) },
    });
  }
}

/** Every admin on the team with a mailbox. */
export async function approvers(): Promise<Array<{ id: string; name: string; email: string }>> {
  const out: Array<{ id: string; name: string; email: string }> = [];
  for (const m of TEAM) {
    if (m.email && (await canAccessAdmin(m.id))) out.push({ id: m.id, name: m.name, email: m.email });
  }
  return out;
}

export async function notifyApprovers(args: {
  kind: ApprovalKind;
  id: string;
  name: string;
  requesterId: string;
  detail: string;
}): Promise<void> {
  const requester = teamMember(args.requesterId);
  const what = args.kind === "campaign" ? "campaign" : "sequence";
  for (const admin of await approvers()) {
    if (admin.id === args.requesterId) continue;
    const message = approvalEmail({
      greeting: `Hi ${admin.name.split(" ")[0]},`,
      lines: [
        `${requester.name} has asked you to approve the ${what} "${args.name}" in Mailflow.`,
        args.detail,
        "Nothing goes to clients until you approve it. You can also send it back with a note.",
      ],
      button: args.kind === "campaign" ? "Review the campaign" : "Review the sequence",
      url: link(args.kind, args.id),
      signOff: `${requester.name}, via Mailflow`,
    });
    await send({
      fromId: args.requesterId,
      to: admin.email,
      subject: `Approval needed: ${args.name}`,
      ...message,
      audit: { kind: args.kind, id: args.id },
    });
  }
}

export async function notifyRequester(args: {
  kind: ApprovalKind;
  id: string;
  name: string;
  requesterId: string;
  approverId: string;
  approved: boolean;
  note?: string;
  detail?: string;
}): Promise<void> {
  const requester = teamMember(args.requesterId);
  if (!requester.email || args.requesterId === args.approverId) return;
  const approver = teamMember(args.approverId);
  const what = args.kind === "campaign" ? "campaign" : "sequence";
  const lines = args.approved
    ? [`${approver.name} approved your ${what} "${args.name}".`, args.detail ?? ""].filter(Boolean)
    : [
        `${approver.name} sent your ${what} "${args.name}" back.`,
        args.note ? `Their note: ${args.note}` : "",
        "Make the changes, then ask for approval again.",
      ].filter(Boolean);
  const message = approvalEmail({
    greeting: `Hi ${requester.name.split(" ")[0]},`,
    lines,
    button: args.kind === "campaign" ? "Open the campaign" : "Open the sequence",
    url: link(args.kind, args.id),
    signOff: `${approver.name}, via Mailflow`,
  });
  await send({
    fromId: args.approverId,
    to: requester.email,
    subject: args.approved ? `Approved: ${args.name}` : `Sent back: ${args.name}`,
    ...message,
    audit: { kind: args.kind, id: args.id },
  });
}
