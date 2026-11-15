/**
 * The email body as blocks, for the drag-and-drop editor.
 *
 * The body is still stored as the same plain markup it always was, so
 * everything downstream (merge fields, link tracking, the plain-text
 * part, the spam check, A/B tests, sequences, templates) is unchanged.
 * Blocks are a view of that text: a body is split into chunks at blank
 * lines, each chunk becomes one block, and blocks are joined back with a
 * blank line between them. Text the editor doesn't recognise stays a
 * text block with its exact wording, so nothing typed by hand is lost.
 *
 * Block markup, one block per chunk:
 *   text      any lines (**bold**, [link](https://…), "Heading:" lines)
 *   heading   # A heading
 *   button    [Book a call]({{booking_url}}) {button}
 *   image     ![Alt text](https://…)
 *   list      - one
 *             - two
 *   divider   ---
 *
 * Pure: runs in the editor and on the server.
 */

export type BlockKind = "text" | "heading" | "button" | "image" | "list" | "divider";

export type Block =
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "heading"; text: string }
  | { id: string; kind: "button"; label: string; url: string }
  | { id: string; kind: "image"; alt: string; url: string }
  | { id: string; kind: "list"; items: string[] }
  | { id: string; kind: "divider" };

export const HEADING_LINE = /^#\s+(.+?)\s*$/;
/** A button: a link on its own line, marked {button}. The URL may be
 *  empty (a merge field that resolves to nothing is handled at send). */
export const BUTTON_LINE = /^\[([^\]\n]+)\]\(([^)\s]*)\)\s*\{button\}\s*$/;
export const IMAGE_LINE = /^!\[([^\]\n]*)\]\(([^)\s]+)\)\s*$/;
export const DIVIDER_LINE = /^-{3,}\s*$/;
const BULLET_LINE = /^\s*[•\-*]\s+(.*)$/;

let counter = 0;
export function newBlockId(): string {
  counter += 1;
  return `b${Date.now().toString(36)}${counter.toString(36)}`;
}

/** Split a body into blocks. Chunks are separated by one or more blank lines. */
export function parseBody(body: string): Block[] {
  const chunks = body
    .replace(/\r\n/g, "\n")
    .split(/\n[ \t]*\n+/)
    .map((c) => c.replace(/^\n+|\n+$/g, ""))
    .filter((c) => c.trim() !== "");

  return chunks.map((chunk): Block => {
    const id = newBlockId();
    const lines = chunk.split("\n");
    if (lines.length === 1) {
      const line = lines[0].trim();
      let m: RegExpExecArray | null;
      if ((m = HEADING_LINE.exec(line))) return { id, kind: "heading", text: m[1] };
      if ((m = BUTTON_LINE.exec(line))) return { id, kind: "button", label: m[1], url: m[2] };
      if ((m = IMAGE_LINE.exec(line))) return { id, kind: "image", alt: m[1], url: m[2] };
      if (DIVIDER_LINE.test(line)) return { id, kind: "divider" };
    }
    if (lines.every((l) => BULLET_LINE.test(l))) {
      return { id, kind: "list", items: lines.map((l) => BULLET_LINE.exec(l)![1]) };
    }
    return { id, kind: "text", text: chunk };
  });
}

/** One line of markup can't hold a newline, a bracket that would close
 *  the label early, or whitespace in a URL. */
function oneLine(s: string): string {
  return s.replace(/[\r\n]+/g, " ").trim();
}
function labelSafe(s: string): string {
  return oneLine(s).replace(/[[\]]/g, "");
}
function urlSafe(s: string): string {
  return s.replace(/\s+/g, "").replace(/[()]/g, "");
}

export function blockToMarkup(block: Block): string {
  switch (block.kind) {
    case "text":
      return block.text.replace(/\r\n/g, "\n").replace(/\n[ \t]*\n+/g, "\n").trim();
    case "heading":
      return `# ${oneLine(block.text)}`;
    case "button":
      return `[${labelSafe(block.label) || "Button"}](${urlSafe(block.url)}) {button}`;
    case "image":
      // An image with no picture yet has nothing to send.
      return block.url.trim() ? `![${labelSafe(block.alt)}](${urlSafe(block.url)})` : "";
    case "list":
      return block.items
        .map((i) => oneLine(i))
        .filter(Boolean)
        .map((i) => `- ${i}`)
        .join("\n");
    case "divider":
      return "---";
  }
}

export function serializeBlocks(blocks: Block[]): string {
  return blocks
    .map(blockToMarkup)
    .filter((s) => s.trim() !== "")
    .join("\n\n");
}

/** A fresh block of a kind, as dropped from the palette. */
export function emptyBlock(kind: BlockKind): Block {
  const id = newBlockId();
  switch (kind) {
    case "text":
      return { id, kind, text: "" };
    case "heading":
      return { id, kind, text: "" };
    case "button":
      return { id, kind, label: "Book a 15-minute call", url: "{{booking_url}}" };
    case "image":
      return { id, kind, alt: "", url: "" };
    case "list":
      return { id, kind, items: [""] };
    case "divider":
      return { id, kind };
  }
}

/** A button or image URL the email can actually use: https, or a merge
 *  field that becomes one. Empty is allowed for a button (it falls back
 *  to "just reply" at send). */
export function usableUrl(url: string, kind: "button" | "image"): boolean {
  const u = url.trim();
  if (!u) return kind === "button";
  if (/^\{\{\s*[a-z0-9_]+\s*\}\}$/i.test(u)) return true;
  return /^https:\/\/[^\s"'<>()]+$/i.test(u);
}
