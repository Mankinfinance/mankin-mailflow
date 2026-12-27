/**
 * Data health: what's wrong with the client records Mailflow sends to,
 * found before a send rather than by a bounce or a client.
 *
 * Every record from the loan book, the pipeline and your own list is
 * checked for: an email address that can't work, one that's very likely
 * a typo of a common provider (with the fix), a name that will be
 * greeted "Hi there" or may be a surname, a shared mailbox such as
 * accounts@ where the greeting may not reach the person, and one address
 * on several records with different people's names.
 *
 * Pure: records in, issues out.
 */

import { checkedGreeting, nameIssue } from "@/lib/campaigns/names";

export type HealthSource = "settlements" | "deals" | "contacts";

export interface HealthRecord {
  source: HealthSource;
  /** The record's id in its source, for finding it there. */
  id: string;
  name: string;
  email: string;
  /** What "Hi {{first_name}}" will say for this record. */
  greeting: string;
  brokerId: string;
  /** From the do-not-market list, when they're on it. */
  status?: "active" | "unsubscribed" | "bounced";
}

export type HealthKind =
  | "email-invalid"
  | "email-typo"
  | "name-fix"
  | "name-check"
  | "shared-mailbox"
  | "shared-email";

export interface HealthIssue {
  kind: HealthKind;
  /** "fix": wrong today. "check": worth a look. */
  severity: "fix" | "check";
  record: HealthRecord;
  /** One plain sentence. */
  detail: string;
  /** The corrected address, for a typo. */
  suggestion?: string;
}

export const HEALTH_KIND_LABEL: Record<HealthKind, string> = {
  "email-typo": "Email typo",
  "email-invalid": "Email can't work",
  "name-fix": "Will get \"Hi there\"",
  "name-check": "Name to check",
  "shared-mailbox": "Shared mailbox",
  "shared-email": "Same email, different people",
};

/* The providers Australian clients actually use. An address one or two
   letters away from one of these is almost always a typo of it. */
const KNOWN_DOMAINS = [
  "gmail.com", "googlemail.com",
  "hotmail.com", "hotmail.com.au", "outlook.com", "outlook.com.au", "live.com", "live.com.au", "msn.com",
  "yahoo.com", "yahoo.com.au", "y7mail.com", "ymail.com",
  "icloud.com", "me.com", "mac.com",
  "bigpond.com", "bigpond.com.au", "bigpond.net.au", "telstra.com",
  "optusnet.com.au", "tpg.com.au", "iinet.net.au", "internode.on.net", "westnet.com.au", "ozemail.com.au",
  "dodo.com.au", "aussiebb.com.au", "aol.com", "protonmail.com", "proton.me",
];
const KNOWN = new Set(KNOWN_DOMAINS);

/* Mailboxes a team shares rather than a person reads. */
const SHARED_LOCAL = new Set([
  "accounts", "account", "admin", "info", "office", "reception", "enquiries", "enquiry", "contact", "hello",
  "sales", "mail", "support", "accounts.payable", "accountspayable", "finance", "team", "bookkeeping",
]);

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      /* Swapped neighbours ("gmial") count as one slip, not two. */
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        prev[j] = Math.min(prev[j], diag);
      }
      diag = up;
    }
  }
  return prev[b.length];
}

/** What's wrong with an address, if anything. */
export function emailProblem(
  raw: string,
): { kind: "email-invalid" | "email-typo"; detail: string; suggestion?: string } | null {
  const email = raw.trim().toLowerCase();
  if (!email) return null;
  if (/\s/.test(email) || !/^[^@]+@[^@]+$/.test(email)) {
    return { kind: "email-invalid", detail: "Not a valid email address (a space, or no single @)." };
  }
  const [local, domain] = email.split("@");
  if (!local || !domain.includes(".") || domain.startsWith(".") || domain.endsWith(".") || domain.includes("..") || /\.$|^\.|\.\./.test(local)) {
    return { kind: "email-invalid", detail: "Not a valid email address (the part after @ isn't a real domain)." };
  }
  if (KNOWN.has(domain)) return null;

  /* A common provider with a slip in it: hotmal.com, gmial.com, gmail.con. */
  const tldFixed = domain.replace(/\.(con|cmo|comm|cpm|vom|xom|om|co)$/, ".com");
  let best: { domain: string; d: number } | null = null;
  for (const candidate of new Set([domain, tldFixed])) {
    for (const k of KNOWN_DOMAINS) {
      const d = candidate === k ? (candidate === domain ? 0 : 1) : editDistance(candidate, k) + (candidate === domain ? 0 : 1);
      if (!best || d < best.d) best = { domain: k, d };
    }
  }
  /* Short domains sit close to real companies' (aon.com is not aol.com),
     so the shorter the domain, the less slack. */
  const limit = domain.length >= 10 ? 2 : domain.length >= 8 ? 1 : 0;
  if (best && best.d > 0 && best.d <= limit) {
    return {
      kind: "email-typo",
      detail: `"${domain}" looks like a typo of ${best.domain}. Mail to it will bounce or go to a stranger.`,
      suggestion: `${local}@${best.domain}`,
    };
  }
  return null;
}

export interface HealthReport {
  scanned: number;
  /** Records with no email at all, which Mailflow can't reach. */
  noEmail: number;
  issues: HealthIssue[];
  counts: Record<HealthKind, number>;
  /** Records with at least one "fix". */
  toFix: number;
  toCheck: number;
}

export function scanHealth(records: HealthRecord[], noEmail = 0): HealthReport {
  const issues: HealthIssue[] = [];

  /* One address, several people: group first. */
  const byEmail = new Map<string, HealthRecord[]>();
  for (const r of records) {
    const e = r.email.trim().toLowerCase();
    if (e) byEmail.set(e, [...(byEmail.get(e) ?? []), r]);
  }

  for (const r of records) {
    const email = r.email.trim().toLowerCase();
    const problem = emailProblem(email);
    if (problem) {
      issues.push({
        ...problem,
        detail: r.status === "bounced" ? `${problem.detail} It has already bounced once.` : problem.detail,
        severity: "fix",
        record: r,
      });
    }

    const greeting = checkedGreeting(r.greeting);
    const name = nameIssue(r.name, greeting);
    if (name) {
      issues.push({
        kind: name.severity === "fix" ? "name-fix" : "name-check",
        severity: name.severity,
        record: { ...r, greeting },
        detail: `${name.reason}. They'll be greeted "Hi ${greeting},".`,
      });
    }

    const local = email.split("@")[0] ?? "";
    if (SHARED_LOCAL.has(local)) {
      issues.push({
        kind: "shared-mailbox",
        severity: "check",
        record: r,
        detail: `${local}@ is usually a shared mailbox. The person greeted may not be the one who reads it; a personal address is better if you have one.`,
      });
    }

    const same = byEmail.get(email) ?? [];
    const others = same.filter((o) => o !== r && checkedGreeting(o.greeting) !== checkedGreeting(r.greeting));
    if (others.length > 0 && same[0] === r) {
      const names = [...new Set(same.map((o) => o.name || o.greeting))];
      issues.push({
        kind: "shared-email",
        severity: "check",
        record: r,
        detail: `The same address is on ${same.length} records (${names.join(", ")}). Mailflow sends once, greeting the first; check the address belongs to the right person.`,
      });
    }
  }

  const counts = Object.fromEntries(
    (Object.keys(HEALTH_KIND_LABEL) as HealthKind[]).map((k) => [k, issues.filter((i) => i.kind === k).length]),
  ) as Record<HealthKind, number>;
  const fixIds = new Set(issues.filter((i) => i.severity === "fix").map((i) => `${i.record.source}:${i.record.id}`));
  const checkIds = new Set(
    issues.filter((i) => i.severity === "check").map((i) => `${i.record.source}:${i.record.id}`),
  );
  /* Worst first, then by name. */
  issues.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "fix" ? -1 : 1) ||
      kindOrder(a.kind) - kindOrder(b.kind) ||
      a.record.name.localeCompare(b.record.name),
  );
  return {
    scanned: records.length,
    noEmail,
    issues,
    counts,
    toFix: fixIds.size,
    toCheck: [...checkIds].filter((id) => !fixIds.has(id)).length,
  };
}

function kindOrder(k: HealthKind): number {
  return ["email-invalid", "email-typo", "name-fix", "shared-email", "name-check", "shared-mailbox"].indexOf(k);
}
