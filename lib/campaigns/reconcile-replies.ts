import "server-only";
import { repos } from "@/lib/db/repos";
import { teamMember } from "@/lib/team";
import {
  OutlookReadError,
  searchMessagesBySubject,
} from "@/lib/clients/outlook-read";
import { isAutomated, stripReplyPrefixes } from "./unsubscribe-requests";

/**
 * Who replied to a campaign.
 *
 * A reply is the strongest sign an email landed: stronger than a click,
 * and impossible for a mail filter to fake. Clients reply to the broker
 * the campaign sent as, so once an hour this reads that mailbox for
 * replies to each recent campaign and marks the recipient: when, and the
 * first words they wrote.
 *
 * Kept narrow on purpose. Graph searches on the campaign's subject, and
 * a message only counts if it came from someone the campaign was sent
 * to, its subject is a reply to that campaign's subject, and a person
 * wrote it (out-of-office and other automatic replies don't count).
 * Nothing else in the mailbox is kept or looked at twice.
 *
 * Unsubscribe requests in replies are handled by reconcile-unsubscribes,
 * on the same hourly pass.
 */

/** Campaigns this recent are checked for replies. */
export const REPLY_WINDOW_DAYS = 21;

const MERGE_TOKEN = /\{\{\s*[a-z_]+\s*\}\}/gi;

/** "{{first_name}}, your rate" -> a test that a reply's subject is to it. */
export function subjectMatcher(
  templates: string[],
): (subject: string) => boolean {
  const patterns = templates
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const parts = t
        .split(MERGE_TOKEN)
        .map((p) =>
          p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
        );
      return new RegExp(`^${parts.join(".{0,80}?")}$`, "i");
    });
  return (subject) => {
    // "Re: [Test] Subject" from a team member replying to a test.
    const s = stripReplyPrefixes(
      stripReplyPrefixes(subject).replace(/^\[test\]\s*/i, ""),
    ).trim();
    return patterns.some((p) => p.test(s));
  };
}

/** The longest stretch of the subject with no merge field in it, as
 *  plain words, for Graph's search. */
export function searchWords(template: string): string {
  const chunks = template.split(MERGE_TOKEN).map((c) =>
    c
      .replace(/[^\p{L}\p{N}\s']/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  return (
    chunks
      .sort((a, b) => b.length - a.length)[0]
      ?.split(" ")
      .slice(0, 8)
      .join(" ") ?? ""
  );
}

/** What they wrote, above the quoted original, in a line or two. */
export function replySnippet(body: string): string {
  const lines: string[] = [];
  for (const raw of body.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (
      /^(>|-{2,}|_{5,}|from:|sent:|on .+wrote:?$|get outlook for|sent from my)/i.test(
        line,
      )
    )
      break;
    if (line) lines.push(line);
    if (lines.join(" ").length > 240) break;
  }
  const text = lines.join(" ").replace(/\s+/g, " ").trim();
  return text.length > 240 ? `${text.slice(0, 237).trimEnd()}...` : text;
}

export interface ReplyPassResult {
  campaigns: number;
  replies: number;
  /** True when Mail.Read hasn't been granted, so nothing could be read. */
  needsConsent: boolean;
  skipped: Array<{ campaign: string; reason: string }>;
}

export async function reconcileReplies(
  opts: { now?: Date } = {},
): Promise<ReplyPassResult> {
  const now = opts.now ?? new Date();
  const result: ReplyPassResult = {
    campaigns: 0,
    replies: 0,
    needsConsent: false,
    skipped: [],
  };
  const cutoff = now.getTime() - REPLY_WINDOW_DAYS * 86_400_000;
  const recent = (
    await repos().campaign.list({ statuses: ["sending", "sent"] })
  ).filter((c) => c.startedAt && c.startedAt.getTime() >= cutoff);

  for (const campaign of recent) {
    const mailbox = teamMember(campaign.fromBrokerId).email;
    if (!mailbox || !campaign.startedAt) continue;
    const matches = subjectMatcher([campaign.subject, campaign.subjectB ?? ""]);
    let messages;
    try {
      messages = await searchMessagesBySubject({
        mailbox,
        words: searchWords(campaign.subject),
        since: campaign.startedAt,
      });
    } catch (err) {
      if (err instanceof OutlookReadError && err.needsConsent) {
        result.needsConsent = true;
        break;
      }
      result.skipped.push({
        campaign: campaign.id,
        reason: (err instanceof Error ? err.message : String(err)).slice(
          0,
          200,
        ),
      });
      continue;
    }
    result.campaigns += 1;

    /* Earliest reply per person. */
    const firstByEmail = new Map<string, { at: Date; body: string }>();
    for (const m of messages) {
      const from = m.from.trim().toLowerCase();
      if (!from || from === mailbox.toLowerCase()) continue;
      if (isAutomated({ from, subject: m.subject, body: m.body })) continue;
      if (!matches(m.subject)) continue;
      const seen = firstByEmail.get(from);
      if (!seen || m.receivedAt < seen.at)
        firstByEmail.set(from, { at: m.receivedAt, body: m.body });
    }

    for (const [email, reply] of firstByEmail) {
      const recipient = await repos().campaign.findRecipient(
        campaign.id,
        email,
      );
      if (!recipient || recipient.status !== "sent" || recipient.repliedAt)
        continue;
      await repos().campaign.updateRecipient(recipient.id, {
        repliedAt: reply.at,
        replySnippet: replySnippet(reply.body) || null,
      });
      result.replies += 1;
    }
  }
  return result;
}
