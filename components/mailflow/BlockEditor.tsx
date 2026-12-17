"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Heading as HeadingIcon,
  Image as ImageIcon,
  List as ListIcon,
  Minus,
  MousePointerClick,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import {
  emptyBlock,
  parseBody,
  serializeBlocks,
  usableUrl,
  newBlockId,
  type Block,
  type BlockKind,
} from "@/lib/campaigns/blocks";

/**
 * The drag-and-drop email editor.
 *
 * Blocks are dragged in from the strip at the top (or clicked, which
 * adds one after the selected block) and dragged by their handle to
 * reorder. Every block also has move up / move down buttons, because
 * drag and drop doesn't work on phones or for anyone using a keyboard.
 *
 * It edits the same plain markup the Text view shows (see
 * lib/campaigns/blocks.ts), so switching views never loses anything and
 * the email is sent exactly as before.
 */

export interface LibraryImage {
  id: string;
  name: string;
  alt: string;
}

/** Upload one picture to the File manager. */
async function uploadImage(
  file: File,
): Promise<{ ok: true; img: LibraryImage } | { ok: false; error: string }> {
  try {
    const body = new FormData();
    body.append("file", file);
    const resp = await fetch("/api/files/upload", { method: "POST", body });
    const result = (await resp.json()) as
      | { ok: true; file: { id: string; name: string; altText?: string } }
      | { ok: false; error: string };
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, img: { id: result.file.id, name: result.file.name, alt: result.file.altText ?? "" } };
  } catch {
    return { ok: false, error: "That upload didn't reach the server. Try again." };
  }
}

/** A readable description from a file name: "team-photo_2026.png" -> "team photo 2026". */
function altFromName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
}

/** Picture files in a drop or a paste. */
function imageFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const file = item instanceof File ? item : (item as DataTransferItem).kind === "file" ? (item as DataTransferItem).getAsFile() : null;
    if (file && file.type.startsWith("image/")) out.push(file);
  }
  return out;
}

const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

export interface BlockEditorHandle {
  /** Put text (a merge field) where the cursor was last, or at the end. */
  insertText: (text: string) => void;
}

const PALETTE: Array<{ kind: BlockKind; label: string; Icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }> = [
  { kind: "text", label: "Text", Icon: Type },
  { kind: "heading", label: "Heading", Icon: HeadingIcon },
  { kind: "button", label: "Button", Icon: MousePointerClick },
  { kind: "image", label: "Image", Icon: ImageIcon },
  { kind: "list", label: "List", Icon: ListIcon },
  { kind: "divider", label: "Divider", Icon: Minus },
];

const KIND_LABEL: Record<BlockKind, string> = {
  text: "Text",
  heading: "Heading",
  button: "Button",
  image: "Image",
  list: "List",
  divider: "Divider",
};

type Drag = { type: "new"; kind: BlockKind } | { type: "move"; id: string };

type Focus = {
  blockId: string;
  field: "text" | "label" | "url" | "alt" | "items";
  el: HTMLInputElement | HTMLTextAreaElement;
};

export const BlockEditor = React.forwardRef<
  BlockEditorHandle,
  {
    value: string;
    onChange: (body: string) => void;
    images: LibraryImage[];
    /** Public base address for uploaded images, e.g. https://mail…/ */
    appUrl: string;
    invalid?: boolean;
  }
>(function BlockEditor({ value, onChange, images, appUrl, invalid }, ref) {
  const [blocks, setBlocks] = React.useState<Block[]>(() => parseBody(value));
  const [selected, setSelected] = React.useState<string | null>(null);
  const [dropAt, setDropAt] = React.useState<number | null>(null);
  const [draggable, setDraggable] = React.useState<string | null>(null);
  const [movingId, setMovingId] = React.useState<string | null>(null);
  const [announce, setAnnounce] = React.useState("");
  const emitted = React.useRef(value);
  const drag = React.useRef<Drag | null>(null);
  const focus = React.useRef<Focus | null>(null);
  const [library, setLibrary] = React.useState(images);
  const [uploadNote, setUploadNote] = React.useState<{ tone: "busy" | "error"; text: string } | null>(null);
  /* The latest blocks, for an insert that lands after an upload. */
  const blocksRef = React.useRef(blocks);
  React.useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);

  /* The body can change from outside: the Text view, "Correct it" on a
     merge-field typo, a template. Re-read it then, and only then, so
     typing here doesn't reset the blocks' identities on every key. */
  React.useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setBlocks(parseBody(value));
    }
  }, [value]);

  function commit(next: Block[]) {
    setBlocks(next);
    const body = serializeBlocks(next);
    emitted.current = body;
    if (body !== value) onChange(body);
  }

  function patch(id: string, changes: Partial<Block>) {
    commit(blocks.map((b) => (b.id === id ? ({ ...b, ...changes } as Block) : b)));
  }

  function insertAt(index: number, block: Block) {
    const next = [...blocks];
    next.splice(index, 0, block);
    commit(next);
    setSelected(block.id);
    setAnnounce(`${KIND_LABEL[block.kind]} added.`);
  }

  function addKind(kind: BlockKind) {
    const at = selected ? blocks.findIndex((b) => b.id === selected) + 1 : blocks.length;
    insertAt(at > 0 ? at : blocks.length, emptyBlock(kind));
  }

  function move(id: string, to: number) {
    const from = blocks.findIndex((b) => b.id === id);
    if (from < 0) return;
    const next = [...blocks];
    const [b] = next.splice(from, 1);
    const target = Math.max(0, Math.min(next.length, to > from ? to - 1 : to));
    next.splice(target, 0, b);
    commit(next);
    setAnnounce(`${KIND_LABEL[b.kind]} moved to position ${target + 1} of ${next.length}.`);
  }

  function remove(id: string) {
    const b = blocks.find((x) => x.id === id);
    commit(blocks.filter((x) => x.id !== id));
    if (selected === id) setSelected(null);
    if (b) setAnnounce(`${KIND_LABEL[b.kind]} removed.`);
  }

  function duplicate(id: string) {
    const i = blocks.findIndex((b) => b.id === id);
    if (i < 0) return;
    const copy = { ...blocks[i], id: newBlockId() } as Block;
    if (copy.kind === "list") copy.items = [...copy.items];
    insertAt(i + 1, copy);
  }

  /**
   * Upload dropped or pasted pictures and place each as an Image block at
   * `index` (after the selected block, or at the end, when not given).
   */
  async function addPictures(files: File[], index?: number) {
    if (files.length === 0) return;
    setUploadNote({
      tone: "busy",
      text: files.length === 1 ? "Uploading the picture…" : `Uploading ${files.length} pictures…`,
    });
    const base = appUrl.replace(/\/+$/, "");
    const added: Block[] = [];
    const failed: string[] = [];
    for (const file of files) {
      const r = await uploadImage(file);
      if (!r.ok) {
        failed.push(`${file.name || "A picture"}: ${r.error}`);
        continue;
      }
      setLibrary((l) => [r.img, ...l]);
      added.push({
        id: newBlockId(),
        kind: "image",
        url: `${base}/api/files/${r.img.id}`,
        alt: r.img.alt || altFromName(r.img.name),
      });
    }
    if (added.length > 0) {
      const cur = blocksRef.current;
      const sel = selected ? cur.findIndex((b) => b.id === selected) : -1;
      const at = index ?? (sel >= 0 ? sel + 1 : cur.length);
      const next = [...cur];
      next.splice(Math.min(at, next.length), 0, ...added);
      commit(next);
      setSelected(added[added.length - 1].id);
      setAnnounce(`${added.length} picture${added.length === 1 ? "" : "s"} added.`);
    }
    setUploadNote(failed.length ? { tone: "error", text: failed.join(" ") } : null);
  }

  React.useImperativeHandle(ref, () => ({
    insertText(text: string) {
      const f = focus.current;
      const target = f ? blocks.find((b) => b.id === f.blockId) : undefined;
      if (f && target && document.contains(f.el)) {
        const el = f.el;
        const current = el.value;
        const start = el.selectionStart ?? current.length;
        const end = el.selectionEnd ?? current.length;
        const nextValue = current.slice(0, start) + text + current.slice(end);
        if (f.field === "items") {
          patch(target.id, { items: nextValue.split("\n") } as Partial<Block>);
        } else {
          patch(target.id, { [f.field]: nextValue } as Partial<Block>);
        }
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(start + text.length, start + text.length);
        });
        return;
      }
      // Nowhere chosen: the end of the last text block, or a new one.
      const lastText = [...blocks].reverse().find((b) => b.kind === "text");
      if (lastText && lastText.kind === "text") {
        patch(lastText.id, { text: `${lastText.text}${lastText.text ? " " : ""}${text}` });
      } else {
        insertAt(blocks.length, { id: newBlockId(), kind: "text", text });
      }
    },
  }));

  const onFocusField = (blockId: string, field: Focus["field"]) =>
    (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      focus.current = { blockId, field, el: e.currentTarget };
      setSelected(blockId);
    };

  /* ---- drag and drop ---- */

  function dragOverBlock(e: React.DragEvent, index: number) {
    const files = !drag.current && hasFiles(e);
    if (!drag.current && !files) return;
    e.preventDefault();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    setDropAt(after ? index + 1 : index);
    e.dataTransfer.dropEffect = files || drag.current?.type === "new" ? "copy" : "move";
  }

  function drop(e: React.DragEvent) {
    e.preventDefault();
    const d = drag.current;
    const at = dropAt ?? blocks.length;
    drag.current = null;
    setDropAt(null);
    setDraggable(null);
    setMovingId(null);
    if (!d) {
      /* Pictures dragged in from the desktop or a folder. */
      const files = imageFiles(e.dataTransfer.files);
      if (files.length > 0) void addPictures(files, at);
      else if (e.dataTransfer.files.length > 0) {
        setUploadNote({ tone: "error", text: "Only pictures can be dropped in (PNG, JPG, GIF or WebP)." });
      }
      return;
    }
    if (d.type === "new") insertAt(at, emptyBlock(d.kind));
    else move(d.id, at);
  }

  function endDrag() {
    drag.current = null;
    setDropAt(null);
    setDraggable(null);
    setMovingId(null);
  }

  return (
    <div
      className="rounded-md border"
      style={{ borderColor: invalid ? "#c74b47" : "var(--color-hairline)" }}
      onPaste={(e) => {
        /* A copied screenshot or picture becomes an Image block. Text
           pastes into the field as usual. */
        const files = imageFiles(e.clipboardData?.items);
        if (files.length === 0) return;
        e.preventDefault();
        void addPictures(files);
      }}
    >
      {/* Palette */}
      <div
        className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2"
        style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-hairline)" }}
      >
        <span className="mr-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-faint">
          Drag in
        </span>
        {PALETTE.map(({ kind, label, Icon }) => (
          <button
            key={kind}
            type="button"
            draggable
            onDragStart={(e) => {
              drag.current = { type: "new", kind };
              e.dataTransfer.effectAllowed = "copy";
              e.dataTransfer.setData("text/plain", label);
            }}
            onDragEnd={endDrag}
            onClick={() => addKind(kind)}
            title={`Drag into the email, or click to add a ${label.toLowerCase()} block`}
            className="mf-quiet flex cursor-grab items-center gap-1 rounded-md border border-hairline bg-surface px-2 py-1 text-[11.5px] font-semibold text-ink-soft hover:text-brand active:cursor-grabbing"
          >
            <Icon size={13} strokeWidth={1.7} />
            {label}
          </button>
        ))}
      </div>

      {/* Canvas */}
      <div
        className="px-3 py-3 sm:px-5"
        style={{ backgroundColor: "#f7f5f0" }}
        onDragOver={(e) => {
          if (!drag.current && !hasFiles(e)) return;
          e.preventDefault();
          if (blocks.length === 0 || e.target === e.currentTarget) setDropAt(blocks.length);
        }}
        onDragLeave={(e) => {
          if (!drag.current && e.currentTarget === e.target) setDropAt(null);
        }}
        onDrop={drop}
      >
        <div
          className="mx-auto max-w-[620px] rounded-md bg-white px-3 py-3 sm:px-5"
          style={{ fontFamily: "Arial, Helvetica, sans-serif", boxShadow: "0 1px 2px rgba(20,22,40,0.06)" }}
        >
          {blocks.length === 0 && (
            <div
              className="rounded-md border-2 border-dashed px-4 py-10 text-center text-[12.5px] text-ink-mute"
              style={{ borderColor: dropAt !== null ? "#4151a8" : "var(--color-hairline)" }}
            >
              Drag a block here, or click one above. You can also drop or paste a picture.
            </div>
          )}
          {blocks.map((block, i) => (
            <React.Fragment key={block.id}>
              <DropLine show={dropAt === i} />
              <div
                draggable={draggable === block.id}
                onDragStart={(e) => {
                  drag.current = { type: "move", id: block.id };
                  setMovingId(block.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", KIND_LABEL[block.kind]);
                }}
                onDragEnd={endDrag}
                onDragOver={(e) => dragOverBlock(e, i)}
                onDrop={drop}
                onClick={() => setSelected(block.id)}
                className="group relative -mx-1 flex gap-1 rounded-md px-1 py-1"
                style={{
                  outline: selected === block.id ? "1.5px solid #9aa6e6" : "none",
                  opacity: movingId === block.id ? 0.4 : 1,
                }}
              >
                <button
                  type="button"
                  aria-label={`Drag to move this ${KIND_LABEL[block.kind].toLowerCase()} block`}
                  title="Drag to move"
                  onMouseDown={() => setDraggable(block.id)}
                  onMouseUp={() => setDraggable(null)}
                  onTouchStart={() => setSelected(block.id)}
                  className="mt-1 flex h-6 w-5 shrink-0 cursor-grab items-center justify-center rounded text-ink-faint opacity-40 hover:bg-paper hover:opacity-100 group-hover:opacity-100 active:cursor-grabbing"
                >
                  <GripVertical size={14} />
                </button>

                <div className="min-w-0 flex-1">
                  <BlockBody
                    block={block}
                    onPatch={(c) => patch(block.id, c)}
                    onFocusField={(f) => onFocusField(block.id, f)}
                    images={library}
                    appUrl={appUrl}
                    onUploaded={(img) => setLibrary((l) => [img, ...l])}
                  />
                </div>

                <div
                  className="absolute -top-3 right-1 z-10 flex gap-0.5 rounded-md border border-hairline bg-white p-0.5 opacity-0 shadow-sm transition-opacity focus-within:opacity-100 group-hover:opacity-100"
                  style={selected === block.id ? { opacity: 1 } : undefined}
                >
                  <ToolButton label="Move up" disabled={i === 0} onClick={() => move(block.id, i - 1)}>
                    <ArrowUp size={13} />
                  </ToolButton>
                  <ToolButton
                    label="Move down"
                    disabled={i === blocks.length - 1}
                    onClick={() => move(block.id, i + 2)}
                  >
                    <ArrowDown size={13} />
                  </ToolButton>
                  <ToolButton label="Duplicate" onClick={() => duplicate(block.id)}>
                    <Copy size={13} />
                  </ToolButton>
                  <ToolButton label="Delete" onClick={() => remove(block.id)}>
                    <Trash2 size={13} />
                  </ToolButton>
                </div>
              </div>
            </React.Fragment>
          ))}
          {blocks.length > 0 && (
            <div
              className="h-6"
              onDragOver={(e) => {
                if (!drag.current && !hasFiles(e)) return;
                e.preventDefault();
                setDropAt(blocks.length);
              }}
              onDrop={drop}
            >
              <DropLine show={dropAt === blocks.length} />
            </div>
          )}
          {uploadNote && (
            <p
              role={uploadNote.tone === "error" ? "alert" : "status"}
              className={"mt-1 rounded px-2 py-1 text-[11.5px] " + (uploadNote.tone === "error" ? "bg-danger-soft text-danger" : "bg-paper text-ink-soft")}
            >
              {uploadNote.text}
            </p>
          )}
          <p className="mt-1 border-t pt-2 text-[10.5px] text-ink-faint" style={{ borderColor: "#eceae4" }}>
            Drop a picture anywhere above, or paste a screenshot, to add it. Your signature, the
            licence lines and the unsubscribe footer are added below this when it sends.
          </p>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </div>
  );
});

function DropLine({ show }: { show: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="my-0.5 h-[3px] rounded-full transition-colors"
      style={{ backgroundColor: show ? "#4151a8" : "transparent" }}
    />
  );
}

function ToolButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="flex h-6 w-6 items-center justify-center rounded text-ink-mute hover:bg-paper hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/** A textarea that grows with what's typed, so a block looks like the
 *  paragraph it will become rather than a scrolling box. */
function AutoTextarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

const BARE =
  "w-full resize-none border-0 bg-transparent p-0 outline-none placeholder:text-[#b4b7c2] focus:ring-0";

function BlockBody({
  block,
  onPatch,
  onFocusField,
  images,
  appUrl,
  onUploaded,
}: {
  block: Block;
  onPatch: (changes: Partial<Block>) => void;
  onFocusField: (field: Focus["field"]) => (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  images: LibraryImage[];
  appUrl: string;
  onUploaded: (img: LibraryImage) => void;
}) {
  switch (block.kind) {
    case "text":
      return (
        <AutoTextarea
          aria-label="Text"
          value={block.text}
          placeholder="Write here. **bold** for bold, [words](https://…) for a link."
          onChange={(e) => onPatch({ text: e.target.value })}
          onFocus={onFocusField("text")}
          className={BARE}
          style={{ fontSize: 13.5, lineHeight: 1.55, color: "#1a1a1a" }}
        />
      );
    case "heading":
      return (
        <input
          aria-label="Heading"
          value={block.text}
          placeholder="A heading"
          onChange={(e) => onPatch({ text: e.target.value })}
          onFocus={onFocusField("text")}
          className={BARE}
          style={{ fontSize: 19, fontWeight: 700, color: "#1c2566", lineHeight: 1.3 }}
        />
      );
    case "list":
      return (
        /* A copy of the items as a real bulleted list sits underneath,
           with the text invisible, so each bullet lines up with the
           start of its item even when the item wraps onto two lines. */
        <div className="relative" style={{ fontSize: 13.5, lineHeight: 1.55, color: "#1a1a1a" }}>
          <ul
            aria-hidden="true"
            className="m-0 list-disc pl-[18px] text-transparent marker:text-[#8a8d96]"
            style={{ whiteSpace: "pre-wrap", overflowWrap: "break-word" }}
          >
            {block.items.map((item, i) => (
              <li key={i}>{item || "\u200b"}</li>
            ))}
          </ul>
          <textarea
            aria-label="List, one item per line"
            value={block.items.join("\n")}
            placeholder="One item per line"
            onChange={(e) => onPatch({ items: e.target.value.split("\n") })}
            onFocus={onFocusField("items")}
            className={BARE + " absolute inset-0 h-full overflow-hidden pl-[18px]"}
            style={{ fontSize: 13.5, lineHeight: 1.55, overflowWrap: "break-word" }}
          />
        </div>
      );
    case "divider":
      return <hr className="my-3 border-0 border-t" style={{ borderColor: "#d6d8e0" }} />;
    case "button":
      return <ButtonBlock block={block} onPatch={onPatch} onFocusField={onFocusField} />;
    case "image":
      return (
        <ImageBlock
          block={block}
          onPatch={onPatch}
          onFocusField={onFocusField}
          images={images}
          appUrl={appUrl}
          onUploaded={onUploaded}
        />
      );
  }
}

function ButtonBlock({
  block,
  onPatch,
  onFocusField,
}: {
  block: Extract<Block, { kind: "button" }>;
  onPatch: (changes: Partial<Block>) => void;
  onFocusField: (field: Focus["field"]) => (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
}) {
  const ok = usableUrl(block.url, "button");
  return (
    <div className="py-1">
      <div className="inline-block rounded-md px-1" style={{ backgroundColor: "#1c2566" }}>
        <input
          aria-label="Button text"
          value={block.label}
          placeholder="Button text"
          onChange={(e) => onPatch({ label: e.target.value })}
          onFocus={onFocusField("label")}
          size={Math.max(8, block.label.length + 1)}
          className="border-0 bg-transparent px-4 py-2.5 text-[14px] font-bold text-white outline-none placeholder:text-white/60"
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-ink-mute">Goes to</span>
        <input
          aria-label="Button link"
          value={block.url}
          placeholder="https://… or {{booking_url}}"
          onChange={(e) => onPatch({ url: e.target.value })}
          onFocus={onFocusField("url")}
          className="mono h-[26px] min-w-[200px] flex-1 rounded border px-2 text-[11.5px] text-ink outline-none"
          style={{ borderColor: ok ? "var(--color-hairline)" : "#c74b47" }}
        />
        {block.url !== "{{booking_url}}" && (
          <button
            type="button"
            onClick={() => onPatch({ url: "{{booking_url}}" })}
            className="rounded border border-hairline px-1.5 py-0.5 text-[11px] text-ink-soft hover:text-brand"
          >
            The sender&apos;s booking link
          </button>
        )}
      </div>
      {!ok && (
        <p className="mt-1 text-[11px]" style={{ color: "#8a3733" }}>
          Use a full https:// address or a merge field like {"{{booking_url}}"}.
        </p>
      )}
    </div>
  );
}

function ImageBlock({
  block,
  onPatch,
  onFocusField,
  images,
  appUrl,
  onUploaded,
}: {
  block: Extract<Block, { kind: "image" }>;
  onPatch: (changes: Partial<Block>) => void;
  onFocusField: (field: Focus["field"]) => (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  images: LibraryImage[];
  appUrl: string;
  onUploaded: (img: LibraryImage) => void;
}) {
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [choosing, setChoosing] = React.useState(!block.url);
  const base = appUrl.replace(/\/+$/, "");
  const urlFor = (id: string) => `${base}/api/files/${id}`;

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const resp = await fetch("/api/files/upload", { method: "POST", body });
      const result = (await resp.json()) as
        | { ok: true; file: { id: string; name: string; altText?: string } }
        | { ok: false; error: string };
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const img = { id: result.file.id, name: result.file.name, alt: result.file.altText ?? "" };
      onUploaded(img);
      onPatch({ url: urlFor(img.id), alt: block.alt || img.alt || img.name.replace(/\.[^.]+$/, "") });
      setChoosing(false);
    } catch {
      setError("That upload didn't reach the server. Try again.");
    } finally {
      setUploading(false);
    }
  }

  const ok = usableUrl(block.url, "image");

  return (
    <div className="py-1">
      {block.url && ok && !choosing ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={block.url}
          alt={block.alt}
          className="block max-h-[320px] max-w-full rounded"
          style={{ border: "1px solid #eceae4" }}
        />
      ) : (
        <div className="rounded-md border border-dashed border-hairline bg-paper px-3 py-3">
          {images.length > 0 && (
            <>
              <p className="mb-1.5 text-[11.5px] font-semibold text-ink-soft">From your files</p>
              <div className="mb-2.5 flex max-h-[180px] flex-wrap gap-2 overflow-y-auto">
                {images.map((img) => (
                  <button
                    key={img.id}
                    type="button"
                    title={img.name}
                    onClick={() => {
                      onPatch({ url: urlFor(img.id), alt: block.alt || img.alt || img.name.replace(/\.[^.]+$/, "") });
                      setChoosing(false);
                    }}
                    className="h-[64px] w-[88px] overflow-hidden rounded border border-hairline bg-white hover:outline hover:outline-2 hover:outline-[#9aa6e6]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/files/${img.id}`} alt={img.alt || img.name} className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex cursor-pointer items-center gap-1 rounded border border-hairline bg-white px-2 py-1 text-[11.5px] font-semibold text-brand">
              <Upload size={12} />
              {uploading ? "Uploading…" : "Upload a picture"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="sr-only"
                onChange={(e) => upload(e.target.files?.[0])}
              />
            </label>
            <span className="text-[11px] text-ink-faint">or paste an address</span>
            <input
              aria-label="Image address"
              value={block.url}
              placeholder="https://…"
              onChange={(e) => onPatch({ url: e.target.value })}
              onFocus={onFocusField("url")}
              className="mono h-[26px] min-w-[160px] flex-1 rounded border border-hairline bg-white px-2 text-[11.5px] outline-none"
            />
          </div>
          {block.url && !ok && (
            <p className="mt-1 text-[11px]" style={{ color: "#8a3733" }}>
              Images need a full https:// address.
            </p>
          )}
          {error && <p className="mt-1 text-[11px] text-danger">{error}</p>}
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <input
          aria-label="Image description"
          value={block.alt}
          placeholder="Describe the picture (shown if images are blocked)"
          onChange={(e) => onPatch({ alt: e.target.value })}
          onFocus={onFocusField("alt")}
          className="h-[26px] min-w-[200px] flex-1 rounded border border-hairline px-2 text-[11.5px] outline-none"
        />
        {block.url && !choosing && (
          <button
            type="button"
            onClick={() => setChoosing(true)}
            className="rounded border border-hairline px-1.5 py-0.5 text-[11px] text-ink-soft hover:text-brand"
          >
            Change picture
          </button>
        )}
      </div>
    </div>
  );
}
