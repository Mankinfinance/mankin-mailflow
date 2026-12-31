import { checkedGreeting } from "./names";
import { composeHtmlEmail, composePlainEmail } from "@/lib/email-signature";
import { BUTTON_LINE, DIVIDER_LINE, HEADING_LINE } from "./blocks";
import type { SignatureSettings } from "@/lib/mailflow/settings";

/**
 * Turn a campaign's written body into the exact email one recipient
 * receives: merge fields filled in, links made clickable (and optionally
 * wrapped for click tracking), the broker's signature appended, and the
 * unsubscribe footer that makes the send lawful.
 *
 * Pure module — every URL it needs is passed in, so the tests can render
 * a full email without signing a token or touching the database.
 *
 * The body uses the same light markup as the rest of LoanFlow's emails
 * (see lib/email-signature.ts: **bold**, "Heading:" lines, - bullets),
 * plus one addition campaigns need and one-to-one emails don't:
 * [label](url) links, for the call to action.
 */

/** {{field_name}} — letters, digits and underscores only. */
const MERGE_TOKEN = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi;

/** ![alt](https://example.com/img.png) — matched before links, because
 *  the link pattern would otherwise swallow the same text. */
const MARKDOWN_IMAGE = /!\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)/g;

/** [label](https://example.com) */
const MARKDOWN_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;

/**
 * Replace every {{field}} with its value. Unknown fields collapse to an
 * empty string rather than leaving the raw token in a customer's inbox —
 * the editor warns about them before the broker ever hits send (see
 * unknownMergeFields), so reaching here with one is already a mistake we
 * should fail quietly on.
 */
export function applyMergeFields(
  template: string,
  fields: Record<string, string>,
): string {
  return template.replace(MERGE_TOKEN, (_match, name: string) => {
    const value = fields[name.toLowerCase()];
    return value ?? "";
  });
}

/** What a link-only line becomes when its link has nowhere to go. */
export const EMPTY_LINK_FALLBACK = "Just reply to this email and we'll find a time.";

/**
 * Tidy links whose target merged to nothing.
 *
 * `[Book a time]({{booking_url}})` is how the templates end, and
 * booking_url is empty for any broker who has not set a calendar link.
 * The link pattern only recognises an http(s) target, so an empty one
 * was left as the literal text "[Book a time]()" in the client's
 * email. A line that is nothing but that link becomes an invitation to
 * reply, which is what the link was for; a link inside a sentence
 * keeps its words and loses the brackets.
 */
export function resolveEmptyLinks(body: string): string {
  return body
    .split("\n")
    .map((line) =>
      /^\s*\[[^\]\n]+\]\(\s*\)\s*(\{button\})?\s*$/.test(line)
        ? EMPTY_LINK_FALLBACK
        : line.replace(/\[([^\]\n]+)\]\(\s*\)/g, "$1"),
    )
    .join("\n");
}

/**
 * Merge fields used in the text that aren't in the supplied set. Drives
 * the editor's "this field doesn't exist" warning, so a typo like
 * {{firstname}} is caught while the campaign is still a draft.
 */
export function unknownMergeFields(
  template: string,
  known: readonly string[],
): string[] {
  const knownSet = new Set(known.map((k) => k.toLowerCase()));
  const missing = new Set<string>();
  for (const match of template.matchAll(MERGE_TOKEN)) {
    const name = match[1].toLowerCase();
    if (!knownSet.has(name)) missing.add(name);
  }
  return [...missing];
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const LINK_STYLE =
  "color:#1c2566;text-decoration:underline;font-weight:bold;";
const FOOTER_STYLE =
  "font-family:Arial,Helvetica,sans-serif;font-size:11.5px;line-height:1.5;color:#8a90a2;max-width:640px;margin-top:18px;padding-top:12px;border-top:1px solid #d6d8e0;";

/**
 * Pull [label](url) links out of the body, leaving a placeholder the
 * HTML renderer will carry through untouched.
 *
 * Why a placeholder: bodyToHtml escapes everything it renders, which is
 * the right default for a broker-written body — but it means an anchor
 * built before that step would arrive as visible &lt;a&gt; text. The
 * placeholder is bare alphanumerics and @, so escaping leaves it alone
 * and we can swap in the real anchor afterwards.
 */
function extractLinks(body: string): {
  masked: string;
  links: Array<{ label: string; url: string }>;
  images: Array<{ alt: string; url: string }>;
} {
  const links: Array<{ label: string; url: string }> = [];
  const images: Array<{ alt: string; url: string }> = [];

  /* Images first. `![alt](url)` also matches the link pattern, so
     extracting links first would turn every image into an anchor
     labelled "!alt". */
  let masked = body.replace(MARKDOWN_IMAGE, (_match, alt: string, url: string) => {
    const index = images.length;
    images.push({ alt, url });
    return `@@MFIMG${index}@@`;
  });

  masked = masked.replace(MARKDOWN_LINK, (_match, label: string, url: string) => {
    const index = links.length;
    links.push({ label, url });
    return `@@MFLINK${index}@@`;
  });

  return { masked, links, images };
}

/**
 * Put the images back as <img> tags.
 *
 * `max-width:100%` and `height:auto` because a fixed width is how an
 * email ends up sideways-scrolling on a phone, and Outlook ignores CSS
 * it does not recognise — so the width attribute carries the same
 * intent for clients that only read attributes.
 *
 * The URL is not click-wrapped. Tracking redirects belong on links a
 * person chooses to follow; putting one on an image would count the
 * mail client's own fetch as a click and make the click rate a lie.
 */
/* ---- Blocks: heading, button, divider (see lib/campaigns/blocks.ts) ---- */

type BodyBlock =
  | { kind: "heading"; text: string }
  | { kind: "button"; label: string; url: string }
  | { kind: "divider" };

/**
 * Lift heading, button and divider lines out of the body before the
 * paragraph renderer sees them, leaving a token on its own line in their
 * place. Run before link extraction, so a button's link is taken as a
 * button and not as an inline link.
 */
function extractBlocks(body: string): { masked: string; blocks: BodyBlock[] } {
  const blocks: BodyBlock[] = [];
  const out = body.split("\n").map((line) => {
    const t = line.trim();
    let m: RegExpExecArray | null;
    let block: BodyBlock | null = null;
    if ((m = HEADING_LINE.exec(t))) block = { kind: "heading", text: m[1] };
    else if ((m = BUTTON_LINE.exec(t)) && /^https?:\/\//i.test(m[2])) {
      block = { kind: "button", label: m[1], url: m[2] };
    } else if (DIVIDER_LINE.test(t)) block = { kind: "divider" };
    if (!block) return line;
    blocks.push(block);
    // Blank lines around, so the token is its own paragraph.
    return `\n@@MFBLK${blocks.length - 1}@@\n`;
  });
  return { masked: out.join("\n"), blocks };
}

const BUTTON_TD = "border-radius:6px;background:#1c2566;";
const BUTTON_A =
  "display:inline-block;padding:12px 22px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:6px;";

function restoreBlocksHtml(
  html: string,
  blocks: BodyBlock[],
  wrapUrl: (url: string) => string,
): string {
  const render = (b: BodyBlock): string => {
    switch (b.kind) {
      case "heading":
        return `<h2 style="margin:22px 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:19px;line-height:1.3;font-weight:bold;color:#1c2566;">${escapeHtml(b.text)}</h2>`;
      case "button":
        // A table, so Outlook draws the coloured box too.
        return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0;"><tr><td style="${BUTTON_TD}"><a href="${escapeHtml(wrapUrl(b.url))}" style="${BUTTON_A}">${escapeHtml(b.label)}</a></td></tr></table>`;
      case "divider":
        return `<hr style="border:0;border-top:1px solid #d6d8e0;margin:22px 0;">`;
    }
  };
  return html
    .replace(/<p[^>]*>\s*@@MFBLK(\d+)@@\s*<\/p>/g, (match, raw: string) => {
      const b = blocks[Number(raw)];
      return b ? render(b) : match;
    })
    .replace(/@@MFBLK(\d+)@@/g, (match, raw: string) => {
      const b = blocks[Number(raw)];
      return b ? render(b) : match;
    });
}

function restoreBlocksText(text: string, blocks: BodyBlock[]): string {
  if (blocks.length === 0) return text;
  return text.replace(/@@MFBLK(\d+)@@/g, (match, raw: string) => {
    const b = blocks[Number(raw)];
    if (!b) return match;
    if (b.kind === "heading") return b.text.toUpperCase();
    if (b.kind === "button") return `${b.label}: ${b.url}`;
    return "----------";
  }).replace(/\n{3,}/g, "\n\n");
}

function restoreImagesHtml(
  html: string,
  images: Array<{ alt: string; url: string }>,
): string {
  return html.replace(/@@MFIMG(\d+)@@/g, (match, raw: string) => {
    const image = images[Number(raw)];
    if (!image) return match;
    const src = escapeHtml(image.url);
    const alt = escapeHtml(image.alt);
    return (
      `<img src="${src}" alt="${alt}" width="600" ` +
      `style="width:100%;max-width:600px;height:auto;display:block;border:0;margin:18px 0;">`
    );
  });
}

/**
 * And in plain text, where there is no image to show.
 *
 * The alt text stands in for it. An image with no alt text leaves
 * nothing at all, which is better than a bare URL a reader cannot use
 * — they are reading the text part precisely because images are off.
 */
function restoreImagesText(
  text: string,
  images: Array<{ alt: string; url: string }>,
): string {
  return text.replace(/@@MFIMG(\d+)@@/g, (match, raw: string) => {
    const image = images[Number(raw)];
    if (!image) return match;
    return image.alt.trim() ? `[${image.alt.trim()}]` : "";
  });
}

function restoreLinksHtml(
  html: string,
  links: Array<{ label: string; url: string }>,
  wrapUrl: (url: string) => string,
): string {
  return html.replace(/@@MFLINK(\d+)@@/g, (match, raw: string) => {
    const link = links[Number(raw)];
    if (!link) return match;
    const href = escapeHtml(wrapUrl(link.url));
    return `<a href="${href}" style="${LINK_STYLE}">${escapeHtml(link.label)}</a>`;
  });
}

function restoreLinksText(
  text: string,
  links: Array<{ label: string; url: string }>,
): string {
  return text.replace(/@@MFLINK(\d+)@@/g, (match, raw: string) => {
    const link = links[Number(raw)];
    if (!link) return match;
    // Plain-text readers need the address itself, not the label alone.
    return `${link.label}: ${link.url}`;
  });
}

/**
 * The consent line every campaign carries. Under the Spam Act 2003 a
 * commercial electronic message must identify the sender and offer a
 * working unsubscribe, so this is appended by the renderer rather than
 * left to whoever writes the body.
 *
 * The postal address is passed in rather than read from the
 * environment: it is a setting a broker edits on the settings screen,
 * and this module has to stay pure so a test can render a full email
 * without a process. Empty omits the line rather than printing a
 * guess — the Spam Act wants the sender reachable, and an address
 * nobody can write to is not that.
 */
/** Who a campaign is written for, which decides the footer's consent
 *  line. Clients had finance arranged or discussed; partners are
 *  referral partners, lender BDMs and other industry contacts, for whom
 *  that line would be untrue. */
export type FooterKind = "client" | "partner";
export const FOOTER_KINDS: readonly FooterKind[] = ["client", "partner"];

const FOOTER_REASON: Record<FooterKind, string> = {
  client: "You are receiving this because Mankin Finance has arranged or discussed finance for you.",
  partner: "You are receiving this because you work with Mankin Finance as a referral partner, lender or industry contact.",
};

export function unsubscribeFooterHtml(
  unsubscribeUrl: string,
  postalAddress = "",
  kind: FooterKind = "client",
): string {
  const href = escapeHtml(unsubscribeUrl);
  const postal = postalAddress.trim();
  return [
    `<div style="${FOOTER_STYLE}">`,
    `  ${FOOTER_REASON[kind]}`,
    `  <a href="${href}" style="color:#8a90a2;text-decoration:underline;">Unsubscribe</a>`,
    kind === "client"
      ? `  to stop receiving updates like this, or choose which ones you get on the same page. Loan-specific correspondence about an application in progress will still reach you.`
      : `  to stop receiving updates like this, or choose which ones you get on the same page.`,
    ...(postal ? [`  <br>Mankin Finance Pty Ltd, ${escapeHtml(postal)}`] : []),
    `</div>`,
  ].join("\n");
}

export function unsubscribeFooterText(
  unsubscribeUrl: string,
  postalAddress = "",
  kind: FooterKind = "client",
): string {
  const postal = postalAddress.trim();
  return [
    "—",
    FOOTER_REASON[kind],
    `To stop receiving updates like this, or choose which ones you get, go here: ${unsubscribeUrl}`,
    ...(kind === "client" ? ["Loan-specific correspondence about an application in progress will still reach you."] : []),
    ...(postal ? [`Mankin Finance Pty Ltd, ${postal}`] : []),
  ].join("\n");
}

export interface CampaignLinks {
  /** Per-recipient unsubscribe URL. Required — there is no send without one. */
  unsubscribeUrl: string;
  /** 1x1 open-tracking pixel. Omitted when the campaign has opens off. */
  openPixelUrl?: string;
  /** Rewrites a body link for click tracking. Defaults to identity when
   *  the campaign has click tracking off. */
  wrapUrl?: (url: string) => string;
  /** "View this email in your browser". Omitted on the web page itself. */
  webVersionUrl?: string;
}

export interface RenderCampaignInput {
  subject: string;
  /** The grey line after the subject in the inbox list. Merge fields allowed. */
  preheader?: string;
  body: string;
  fields: Record<string, string>;
  /** Whose signature goes at the bottom. */
  brokerId: string;
  links: CampaignLinks;
  /** Postal address, shown in the signature's navy band. */
  postalAddress?: string;
  /** Signature settings. Omitted, the built-in defaults apply. */
  signature?: SignatureSettings;
  /** Which consent line the footer prints. Omitted, the client one. */
  footer?: FooterKind;
}

export interface RenderedCampaign {
  subject: string;
  html: string;
  text: string;
}

/**
 * Render one recipient's copy. Merge fields are applied to the subject
 * and body first so a {{booking_url}} inside a link target resolves
 * before the link is extracted.
 */
/**
 * Merge fields Mailflow fills in itself (the sender's details, links it
 * minted). Everything else comes from a client's record, and some of
 * that is typed by strangers: a public form's "name" becomes a deal's
 * name becomes {{first_name}}.
 */
const SYSTEM_FIELDS = new Set([
  "broker_name",
  "broker_first_name",
  "broker_phone",
  "broker_email",
  "booking_url",
  "survey_link",
]);

/**
 * Take the email's own syntax out of a client-supplied value, so it
 * stays text. Without this, a form submitted with the name
 * "[Your pre-approval is ready](https://evil.example)" put a working
 * link - wrapped in the firm's own click tracking - into an email from a
 * broker's mailbox. HTML is escaped later anyway; this is about the
 * markdown link and image syntax and the internal placeholders.
 */
export function neutraliseMergeValue(value: string): string {
  return value
    .replace(/[[\]]/g, "")
    .replace(/@@/g, "@")
    .replace(/[\r\n]+/g, " ");
}

function safeFields(fields: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    out[key] = SYSTEM_FIELDS.has(key.toLowerCase()) ? value : neutraliseMergeValue(value ?? "");
  }
  /* "Hi {{first_name}}," never reads "Hi ,": with no name to use, it's
     "Hi there,". */
  out.first_name = checkedGreeting(out.first_name);
  return out;
}

/**
 * Preview text: what Gmail, Outlook and Apple Mail show after the
 * subject in the inbox list. Without it they show the first words of
 * the body ("Hi Sarah,"), which says nothing. It is the first thing in
 * the HTML, hidden in every client, and followed by invisible padding
 * so the body's opening words don't run on after it in the preview.
 */
export function preheaderHtml(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const padding = "&#847;&zwnj;&nbsp;".repeat(60);
  return `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:transparent;">${escapeHtml(clean)}${padding}</div>`;
}

export function renderCampaign(input: RenderCampaignInput): RenderedCampaign {
  const fields = safeFields(input.fields);
  const subject = applyMergeFields(input.subject, fields).trim();
  const mergedBody = resolveEmptyLinks(applyMergeFields(input.body, fields));
  const lifted = extractBlocks(mergedBody);
  const { masked, links, images } = extractLinks(lifted.masked);
  const wrapUrl = input.links.wrapUrl ?? ((url: string) => url);

  const signature = {
    signature: input.signature,
    postalAddress: input.postalAddress,
  };
  const bodyHtml = composeHtmlEmail({
    body: masked,
    brokerId: input.brokerId,
    // Campaigns go out unattended from the cron, so there is no broker
    // sitting in Outlook to insert their own signature.
    appendAppSignature: true,
    signature,
  });

  /* The address is in the signature's navy band now, so the footer
     does not print it a second time. It is only passed to the footer
     when there is no address at all, which prints nothing either way. */
  const parts = [
    preheaderHtml(applyMergeFields(input.preheader ?? "", fields)),
    /* Small and grey, top right: for anyone whose mail client mangles
       the email or blocks its images. */
    input.links.webVersionUrl
      ? `<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.4;color:#8a8d96;text-align:right;max-width:640px;"><a href="${escapeHtml(input.links.webVersionUrl)}" style="color:#8a8d96;text-decoration:underline;">View this email in your browser</a></p>`
      : "",
    restoreBlocksHtml(
      restoreImagesHtml(restoreLinksHtml(bodyHtml, links, wrapUrl), images),
      lifted.blocks,
      wrapUrl,
    ),
    unsubscribeFooterHtml(input.links.unsubscribeUrl, "", input.footer ?? "client"),
  ].filter(Boolean);
  if (input.links.openPixelUrl) {
    parts.push(
      `<img src="${escapeHtml(input.links.openPixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;">`,
    );
  }

  const bodyText = composePlainEmail({
    body: masked,
    brokerId: input.brokerId,
    appendAppSignature: true,
    signature,
  });

  return {
    subject,
    html: parts.join("\n"),
    text: [
      ...(input.links.webVersionUrl
        ? [`View this email in your browser: ${input.links.webVersionUrl}`, ""]
        : []),
      restoreBlocksText(restoreImagesText(restoreLinksText(bodyText, links), images), lifted.blocks),
      "",
      unsubscribeFooterText(input.links.unsubscribeUrl, "", input.footer ?? "client"),
    ].join("\n"),
  };
}
