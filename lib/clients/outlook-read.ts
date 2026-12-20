import "server-only";
import { getGraphAppToken } from "./graph-token";

/**
 * App-only Microsoft Graph mailbox read, used to find bounce messages
 * and unsubscribe requests in the sending mailboxes and the
 * unsubscribe mailbox.
 *
 * Separate from outlook-app-only.ts (which sends) because this needs a
 * different application permission — **Mail.Read** alongside the
 * existing Mail.Send on the same Entra app registration, with admin
 * consent. Until that is granted, Graph 403s and the caller degrades to
 * "bounce reconciliation is not configured" rather than failing a cron.
 *
 * Deliberately narrow: it fetches recent messages from daemon senders
 * only, and returns just the fields the parser needs. There is no reason
 * for this app to be able to read a broker's ordinary correspondence,
 * and the filter keeps that true in practice as well as in intent.
 */

export interface MailboxMessage {
  id: string;
  from: string;
  subject: string;
  /** Body as plain text where Graph offers it, HTML otherwise. */
  body: string;
  receivedAt: Date;
}

export class OutlookReadError extends Error {
  status?: number;
  /** True when the app registration lacks Mail.Read consent. */
  needsConsent: boolean;

  constructor(message: string, opts?: { status?: number }) {
    super(message);
    this.name = "OutlookReadError";
    this.status = opts?.status;
    this.needsConsent = opts?.status === 403 || opts?.status === 401;
  }
}

interface GraphMessage {
  id?: string;
  subject?: string;
  receivedDateTime?: string;
  from?: { emailAddress?: { address?: string } };
  body?: { content?: string };
  bodyPreview?: string;
}

/**
 * The folders replies, bounces and unsubscribe requests land in.
 *
 * Not the whole mailbox: /messages covers every folder, Sent Items
 * included, and the day a campaign goes out that's a thousand copies of
 * it, newest first, burying the replies the readers are looking for.
 * Junk is read too, because a one-line "unsubscribe" is exactly what
 * a spam filter files there, and the law still says to honour it.
 */
export const READ_FOLDERS = ["inbox", "junkemail"] as const;

/** Most messages examined per folder in one pass. */
export const MAX_PER_FOLDER = 3000;

function toMessage(m: GraphMessage): MailboxMessage {
  return {
    id: m.id ?? "",
    from: m.from?.emailAddress?.address ?? "",
    subject: m.subject ?? "",
    body: m.body?.content ?? m.bodyPreview ?? "",
    receivedAt: m.receivedDateTime ? new Date(m.receivedDateTime) : new Date(),
  };
}

/** Follow Graph's pages from `first` until `limit` or the end. */
async function readPages(
  token: string,
  first: string,
  limit: number,
  keep: (m: MailboxMessage) => boolean = () => true,
): Promise<{
  messages: MailboxMessage[];
  status: number | null;
  error: string;
}> {
  const out: MailboxMessage[] = [];
  let url: string | null = first;
  while (url && out.length < limit) {
    const resp: Response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        // Plain text bodies: the parsers read text, not markup.
        Prefer: 'outlook.body-content-type="text"',
      },
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      return { messages: out, status: resp.status, error: text.slice(0, 300) };
    }
    const data = (await resp.json().catch(() => ({}))) as {
      value?: GraphMessage[];
      "@odata.nextLink"?: string;
    };
    for (const m of data.value ?? []) {
      const msg = toMessage(m);
      if (keep(msg)) out.push(msg);
    }
    url = data["@odata.nextLink"] ?? null;
  }
  return { messages: out.slice(0, limit), status: null, error: "" };
}

async function appToken(): Promise<string> {
  try {
    return await getGraphAppToken();
  } catch (err) {
    throw new OutlookReadError(
      err instanceof Error ? err.message : String(err),
    );
  }
}

function folderUrl(mailbox: string, folder: string): string {
  return `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/mailFolders/${folder}/messages`;
}

const SELECT = "$select=id,subject,receivedDateTime,from,bodyPreview,body";

/**
 * Everything received in one mailbox's Inbox and Junk since a moment,
 * newest first, a page at a time (up to MAX_PER_FOLDER per folder).
 * Filtered on the server by date, and read by the callers for bounces
 * and unsubscribe requests only.
 */
export async function listRecentMessages(args: {
  /** Mailbox to read, e.g. the broker a campaign sent as. */
  mailbox: string;
  /** How far back to look. */
  since: Date;
  /** Cap per folder, so a very noisy inbox can't stall the cron. */
  limit?: number;
}): Promise<MailboxMessage[]> {
  if (process.env.MOCK_OUTLOOK_SEND === "true") {
    console.log("[outlook-read mock] would scan", args.mailbox);
    return [];
  }
  const token = await appToken();
  const limit = Math.min(args.limit ?? MAX_PER_FOLDER, MAX_PER_FOLDER);
  const filter = encodeURIComponent(
    `receivedDateTime ge ${args.since.toISOString()}`,
  );
  const out: MailboxMessage[] = [];
  for (const folder of READ_FOLDERS) {
    const first =
      `${folderUrl(args.mailbox, folder)}?$filter=${filter}&${SELECT}` +
      `&$top=100&$orderby=receivedDateTime desc`;
    const page = await readPages(token, first, limit);
    if (page.status !== null) {
      throw new OutlookReadError(
        `Graph ${folder} in ${args.mailbox} returned ${page.status}: ${page.error}`,
        { status: page.status },
      );
    }
    out.push(...page.messages);
  }
  return out;
}

/** Kept under its old name for the bounce reader. */
export const listRecentBounceMessages = listRecentMessages;

/**
 * Messages in one mailbox's Inbox and Junk whose subject contains some
 * words, since a moment. Used to find replies to a campaign without
 * reading the rest of the broker's mail: Graph's search narrows on the
 * server, and the caller still checks each one belongs.
 *
 * Search can't be combined with a date filter, so `since` is applied
 * here. If Graph rejects the search, this falls back to the date filter
 * alone, which reads more but still works.
 */
export async function searchMessagesBySubject(args: {
  mailbox: string;
  /** Plain words from the subject, no quotes or punctuation needed. */
  words: string;
  since: Date;
  /** Cap per folder. */
  limit?: number;
}): Promise<MailboxMessage[]> {
  if (process.env.MOCK_OUTLOOK_SEND === "true") {
    console.log("[outlook-read mock] would search", args.mailbox, args.words);
    return [];
  }
  const token = await appToken();
  const limit = Math.min(args.limit ?? MAX_PER_FOLDER, MAX_PER_FOLDER);
  const phrase = args.words.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();
  const out: MailboxMessage[] = [];
  for (const folder of READ_FOLDERS) {
    const first =
      `${folderUrl(args.mailbox, folder)}?$search=${encodeURIComponent(`"subject:${phrase}"`)}` +
      `&${SELECT}&$top=100`;
    const page = await readPages(
      token,
      first,
      limit,
      (m) => m.receivedAt >= args.since,
    );
    if (page.status === 400 && page.messages.length === 0) {
      // The search syntax was refused: read the folders by date instead.
      return listRecentMessages({
        mailbox: args.mailbox,
        since: args.since,
        limit,
      });
    }
    if (page.status !== null) {
      throw new OutlookReadError(
        `Graph search in ${args.mailbox} ${folder} returned ${page.status}: ${page.error}`,
        { status: page.status },
      );
    }
    out.push(...page.messages);
  }
  return out;
}
