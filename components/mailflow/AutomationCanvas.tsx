"use client";

import * as React from "react";
import {
  Clock,
  GitBranch,
  LogOut,
  Mail,
  Maximize2,
  Minus,
  MessageSquareQuote,
  Plus,
  Shuffle,
  Zap,
} from "lucide-react";
import type { AutomationFlow, AutomationNode } from "@/lib/automations/types";
import { describeTrigger } from "@/lib/automations/triggers";
import { describeCondition } from "@/lib/automations/engine";
import type { AutomationNodeStats } from "@/lib/db/repos";
import { editableFields } from "@/lib/automations/edit";
import type { NewStep, Slot } from "@/lib/automations/shape";

/** Set by the editor so a card can be picked; absent, the canvas is read-only. */
export const CanvasSelection = React.createContext<{
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
} | null>(null);

/** Set by the editor when steps can be added (draft or paused). */
export const CanvasShape = React.createContext<{
  editable: boolean;
  busy: boolean;
  onAdd: (slot: Slot, step: NewStep) => void;
} | null>(null);

/**
 * The sequence, drawn.
 *
 * A vertical column of cards on a dotted canvas, with the condition
 * fanning into two labelled branches. Per-node counts sit on each card
 * because "how many people are sitting here right now" is the question a
 * broker actually opens this screen to answer — a flow diagram without
 * those numbers is documentation, not a dashboard.
 */

export interface AutomationCanvasProps {
  flow: AutomationFlow;
  stats: AutomationNodeStats[];
  /** How many runs are parked on each node. */
  waitingByNode: Record<string, number>;
  entered: number;
  enteredThisMonth: number;
  stageLabel?: string;
  /** Name of the form a signup trigger watches. */
  formName?: string;
  /** The date field's label, for a date-started sequence. */
  dateLabel?: string;
  /** Team member names, so a broker condition reads as a person. */
  brokerNames?: Record<string, string>;
}

export function AutomationCanvas({
  flow,
  stats,
  waitingByNode,
  entered,
  enteredThisMonth,
  stageLabel,
  formName,
  dateLabel,
  brokerNames,
}: AutomationCanvasProps) {
  const statsByNode = new Map(stats.map((s) => [s.nodeId, s]));
  const nodeById = new Map(flow.nodes.map((n) => [n.id, n]));

  /* On a phone the canvas is wider than the screen; start it centred on
     the trunk rather than at the left edge, where there is nothing. */
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = React.useState(1);
  const zoomRef = React.useRef(1);
  React.useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    /* Again whenever the canvas changes width, e.g. when a step's panel
       opens beside it, or a step is added. */
    const centre = () => {
      if (el.scrollWidth > el.clientWidth) {
        el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
      }
    };
    centre();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(centre);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  /* Ctrl (or Cmd) + scroll, and a trackpad pinch, zoom around the
     pointer. A plain scroll still scrolls. */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left + el.scrollLeft;
      const py = e.clientY - rect.top + el.scrollTop;
      const prev = zoomRef.current;
      const next = clampZoom(prev * Math.exp(-e.deltaY * 0.0025));
      setZoom(next);
      requestAnimationFrame(() => {
        el.scrollLeft = (px * next) / prev - (e.clientX - rect.left);
        el.scrollTop = (py * next) / prev - (e.clientY - rect.top);
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  /* Drag the background to move around. Cards and buttons keep their
     clicks: a drag only starts on empty canvas. */
  const drag = React.useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || target.closest("button, a, input, textarea, select, [data-card]")) return;
    const el = scrollRef.current;
    if (!el) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
    el.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const el = scrollRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) setDragging(true);
    d.moved = true;
    el.scrollLeft = d.left - dx;
    el.scrollTop = d.top - dy;
  }
  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    scrollRef.current?.releasePointerCapture?.(e.pointerId);
  }

  function fit() {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const w = content.scrollWidth / zoomRef.current;
    const h = content.scrollHeight / zoomRef.current;
    const next = clampZoom(Math.min(1, (el.clientWidth - 48) / w, (el.clientHeight - 56) / h));
    setZoom(next);
    requestAnimationFrame(() => {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
      el.scrollTop = 0;
    });
  }

  const draw: DrawContext = { nodeById, statsByNode, waitingByNode, brokerNames };

  return (
    <div className="relative">
      <div
        ref={scrollRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`max-h-[78vh] overflow-auto rounded-[14px] border border-black/[0.06] px-4 py-7 sm:px-6 ${
          dragging ? "cursor-grabbing select-none" : "cursor-grab"
        }`}
        style={{
          backgroundColor: "var(--mf-canvas-bg)",
          backgroundImage: "radial-gradient(var(--mf-canvas-dot) 1px, transparent 1px)",
          backgroundSize: `${18 * zoom}px ${18 * zoom}px`,
          boxShadow: "var(--shadow-card)",
        }}
      >
        <div
          ref={contentRef}
          className="mx-auto flex w-max min-w-full flex-col items-center"
          style={{ zoom }}
        >
          <TriggerCard
            label={describeTrigger(flow.trigger, stageLabel, formName, dateLabel)}
            entered={entered}
            thisMonth={enteredThisMonth}
          />
          <PathView
            startId={flow.entryNodeId}
            slot={{ afterId: null }}
            seen={new Set()}
            draw={draw}
            wide
          />
        </div>
      </div>
      <div className="absolute right-3 top-3 z-10 flex items-center gap-0.5 rounded-xl border border-black/[0.06] bg-white/85 p-1 shadow-[0_6px_20px_-8px_rgba(16,21,74,0.35)] backdrop-blur">
        <ZoomButton label="Zoom out" onClick={() => setZoom((z) => clampZoom(z - 0.1))}>
          <Minus size={14} />
        </ZoomButton>
        <button
          type="button"
          onClick={() => setZoom(1)}
          title="Back to 100%"
          className="mf-quiet h-7 min-w-[46px] rounded-md px-1 text-[11.5px] font-semibold tabular-nums text-ink-soft hover:bg-black/[0.05]"
        >
          {Math.round(zoom * 100)}%
        </button>
        <ZoomButton label="Zoom in" onClick={() => setZoom((z) => clampZoom(z + 0.1))}>
          <Plus size={14} />
        </ZoomButton>
        <span className="mx-0.5 h-4 w-px bg-black/10" />
        <ZoomButton label="Fit to screen" onClick={fit}>
          <Maximize2 size={13} />
        </ZoomButton>
      </div>
    </div>
  );
}

function clampZoom(z: number): number {
  return Math.min(1.5, Math.max(0.4, Math.round(z * 100) / 100));
}

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="mf-quiet flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-black/[0.05] hover:text-ink"
    >
      {children}
    </button>
  );
}

interface DrawContext {
  nodeById: Map<string, AutomationNode>;
  statsByNode: Map<string, AutomationNodeStats>;
  waitingByNode: Record<string, number>;
  brokerNames?: Record<string, string>;
}

/**
 * One path of the sequence: its steps in order until it ends or forks,
 * then the fork's two paths side by side, each drawn the same way. A
 * condition inside a condition draws as a fork inside a fork.
 *
 * `slot` is where a step added at the top of this path would go.
 * `seen` guards against a flow that loops back on itself.
 */
function PathView({
  startId,
  slot,
  seen,
  draw,
  wide = false,
}: {
  startId: string | null | undefined;
  slot: Slot;
  seen: Set<string>;
  draw: DrawContext;
  /** The trunk's cards are a little wider than a branch's. */
  wide?: boolean;
}) {
  const steps: AutomationNode[] = [];
  const local = new Set(seen);
  let id = startId;
  while (id && !local.has(id)) {
    const node = draw.nodeById.get(id);
    if (!node) break;
    local.add(id);
    steps.push(node);
    if (node.kind === "condition" || node.kind === "split" || node.kind === "exit") break;
    id = node.next;
  }
  const last = steps[steps.length - 1];
  const fork = last && (last.kind === "condition" || last.kind === "split") ? last : null;
  /* A path that stops without an Exit card can still be added to. */
  const openEnd = !last || (last.kind !== "exit" && !fork);

  return (
    <>
      {steps.map((node, i) => (
        <React.Fragment key={node.id}>
          <Connector slot={i === 0 ? slot : { afterId: steps[i - 1].id }} />
          <NodeCard
            node={node}
            stats={draw.statsByNode.get(node.id)}
            waiting={draw.waitingByNode[node.id] ?? 0}
            brokerNames={draw.brokerNames}
            wide={wide}
          />
        </React.Fragment>
      ))}
      {openEnd && (
        <Connector slot={last ? { afterId: last.id } : slot} end />
      )}
      {fork && (
        /* Two equal columns, so the line down from the fork lands
           exactly where they meet even when one path is wider. */
        <div className="grid items-start" style={{ gridTemplateColumns: "1fr 1fr" }}>
          {(["no", "yes"] as const).map((arm) => (
            <div key={arm} className="relative flex min-w-[330px] flex-col items-center px-2 pt-[22px]">
              {/* The arm: down from the fork, across to this column's centre. */}
              <span
                aria-hidden
                className={"absolute top-[10px] h-px " + (arm === "no" ? "left-1/2 right-0" : "left-0 right-1/2")}
                style={{ backgroundColor: "#c9cbd4" }}
              />
              <span
                aria-hidden
                className={"absolute top-0 h-[10px] w-px " + (arm === "no" ? "right-0" : "left-0")}
                style={{ backgroundColor: "#c9cbd4" }}
              />
              <span
                aria-hidden
                className="absolute left-1/2 top-[10px] h-[12px] w-px"
                style={{ backgroundColor: "#c9cbd4" }}
              />
              <span
                className="text-[10.5px] font-bold"
                style={{ letterSpacing: "0.1em", color: arm === "no" ? "#8a6a22" : "#2f6f4a" }}
              >
                {fork.kind === "split" ? (arm === "no" ? "B" : "A") : arm === "no" ? "NO" : "YES"}
              </span>
              <PathView
                startId={arm === "no" ? fork.nextNo : fork.nextYes}
                slot={{ afterId: fork.id, branch: arm }}
                seen={local}
                draw={draw}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * The line between two steps. When the sequence's shape can change, a
 * small + on it adds a step there. `end` is the open end of a path.
 */
function Connector({ slot, end = false }: { slot: Slot; end?: boolean }) {
  const shape = React.useContext(CanvasShape);
  if (!shape?.editable) {
    return end ? null : (
      <span className="block h-[26px] w-px" style={{ backgroundColor: "#c9cbd4" }} />
    );
  }
  return (
    <div className="flex flex-col items-center">
      <span className="block h-[8px] w-px" style={{ backgroundColor: "#c9cbd4" }} />
      <AddStepButton slot={slot} />
      {!end && <span className="block h-[8px] w-px" style={{ backgroundColor: "#c9cbd4" }} />}
    </div>
  );
}

const ADD_CHOICES: Array<{ label: string; step: NewStep }> = [
  { label: "Email", step: { kind: "send" } },
  { label: "Wait", step: { kind: "delay", days: 3 } },
  { label: "Stop if they opened", step: { kind: "condition", check: "opened", withinDays: 5, endWhen: "yes" } },
  { label: "Stop if they clicked", step: { kind: "condition", check: "clicked", withinDays: 5, endWhen: "yes" } },
  { label: "Stop if they didn't open", step: { kind: "condition", check: "opened", withinDays: 5, endWhen: "no" } },
];

function AddStepButton({ slot }: { slot: Slot }) {
  const shape = React.useContext(CanvasShape)!;
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Add a step here"
        aria-expanded={open}
        disabled={shape.busy}
        onClick={() => setOpen((o) => !o)}
        className="mf-quiet flex h-[22px] w-[22px] items-center justify-center rounded-full border bg-surface text-ink-mute transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
        style={{ borderColor: "#c9cbd4" }}
      >
        <Plus size={12} strokeWidth={2} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-1/2 top-[26px] z-20 w-[190px] -translate-x-1/2 overflow-hidden rounded-md border border-hairline bg-surface py-1 text-left"
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          {ADD_CHOICES.map((c) => (
            <button
              key={c.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                shape.onAdd(slot, c.step);
              }}
              className="mf-quiet block w-full px-3 py-1.5 text-left text-[12px] text-ink hover:bg-paper-warm"
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TriggerCard({
  label,
  entered,
  thisMonth,
}: {
  label: string;
  entered: number;
  thisMonth: number;
}) {
  return (
    <div
      data-card
      className="w-[330px] overflow-hidden rounded-[14px] border shadow-[var(--shadow-card)]"
      style={{ borderColor: "#0c034b", boxShadow: "var(--shadow-card)" }}
    >
      <div
        className="flex items-center gap-1.5 px-3 py-2"
        style={{ backgroundColor: "#0c034b" }}
      >
        <Zap size={13} strokeWidth={1.5} color="#ffffff" />
        <span
          className="text-[10px] font-bold uppercase text-white"
          style={{ letterSpacing: "0.12em" }}
        >
          Trigger
        </span>
      </div>
      <div className="bg-surface px-3 py-3">
        <p className="text-[13px] font-semibold text-ink">{label}</p>
        <NodeStats
          items={[
            { label: "Entered", value: entered },
            { label: "This month", value: thisMonth },
          ]}
        />
      </div>
    </div>
  );
}

const NODE_STYLE: Record<
  string,
  { header: string; ink: string; border: string; label: string }
> = {
  delay: { header: "var(--color-state-draft-bg)", ink: "var(--color-state-draft-ink)", border: "var(--color-hairline)", label: "Delay" },
  send: { header: "var(--color-state-scheduled-bg)", ink: "var(--color-state-scheduled-ink)", border: "var(--color-state-scheduled-line)", label: "Send" },
  condition: { header: "var(--color-state-paused-bg)", ink: "var(--color-state-paused-ink)", border: "var(--color-state-paused-line)", label: "Condition" },
  survey: { header: "var(--color-state-sending-bg)", ink: "var(--color-state-sending-ink)", border: "var(--color-state-sending-line)", label: "Survey" },
  /* Same warm tone as a condition, because a split is a fork too —
     just one decided by share rather than by a question. */
  split: { header: "var(--color-state-paused-bg)", ink: "var(--color-state-paused-ink)", border: "var(--color-state-paused-line)", label: "Split" },
};

function NodeCard({
  node,
  stats,
  waiting,
  brokerNames,
  wide = false,
}: {
  node: AutomationNode;
  stats?: AutomationNodeStats;
  waiting: number;
  brokerNames?: Record<string, string>;
  wide?: boolean;
}) {
  const selection = React.useContext(CanvasSelection);
  const shape = React.useContext(CanvasShape);
  /* A step with nothing to edit can still be opened to remove it. */
  const selectable =
    Boolean(selection) &&
    (editableFields(node).length > 0 || (Boolean(shape?.editable) && node.kind !== "exit"));
  const selected = selection?.selectedId === node.id;
  const pick = selectable
    ? {
        role: "button" as const,
        tabIndex: 0,
        "aria-pressed": selected,
        "aria-label": `Edit step: ${titleFor(node, brokerNames)}`,
        onClick: () => selection!.onSelect(node.id),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            selection!.onSelect(node.id);
          }
        },
      }
    : {};
  const pickClass = selectable
    ? " cursor-pointer transition-shadow hover:ring-2 hover:ring-brand/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
    : "";
  const selectedClass = selected ? " ring-2 ring-brand" : "";

  if (node.kind === "exit") {
    return (
      <div
        {...pick}
        className={
          "flex w-[180px] items-center justify-center gap-1.5 rounded-full border border-dashed px-3 py-1.5" +
          pickClass +
          selectedClass
        }
        style={{ backgroundColor: "#f6f6f3", borderColor: "var(--color-hairline)" }}
        title={node.note || undefined}
      >
        <LogOut size={12} strokeWidth={1.5} className="text-ink-mute" />
        <span className="text-[11.5px] font-semibold text-ink-mute">Exit</span>
      </div>
    );
  }

  const style = NODE_STYLE[node.kind];
  const Icon =
    node.kind === "delay"
      ? Clock
      : node.kind === "send"
        ? Mail
        : node.kind === "survey"
          ? MessageSquareQuote
          : node.kind === "split"
            ? Shuffle
            : GitBranch;

  return (
    <div
      data-card
      {...pick}
      className={
        (wide ? "w-[330px]" : "w-[310px]") +
        " mf-lift overflow-hidden rounded-[14px] border bg-surface shadow-[var(--shadow-card)]" +
        pickClass +
        selectedClass
      }
      style={{ borderColor: style.border, boxShadow: "var(--shadow-card)" }}
    >
      <div
        className="flex items-center gap-1.5 px-3 py-2"
        style={{ backgroundColor: style.header }}
      >
        <Icon size={13} strokeWidth={1.5} style={{ color: style.ink }} />
        <span
          className="text-[10px] font-bold uppercase"
          style={{ letterSpacing: "0.12em", color: style.ink }}
        >
          {style.label}
        </span>
      </div>
      <div className="px-3 py-3">
        <p className="text-[13px] font-semibold text-ink">
          {titleFor(node, brokerNames)}
        </p>
        {(node.kind === "send" || node.kind === "survey") && node.subject && (
          <p className="mono mt-0.5 truncate text-[11px] text-ink-mute">
            {node.subject}
          </p>
        )}
        {node.kind === "split" && (
          <p className="mt-0.5 text-[11.5px] text-ink-mute">
            {node.splitPercent ?? 50}% one way, {100 - (node.splitPercent ?? 50)}% the
            other — fixed per contact
          </p>
        )}
        {node.kind === "condition" && (
          <p className="mt-0.5 text-[11.5px] text-ink-mute">
            {node.condition
              ? /* Nothing to wait for — the contact's record answers it
                   the moment the sequence reaches this step. */
                "Answered from the contact's record"
              : `Waits up to ${node.withinDays ?? 0} days for an answer`}
          </p>
        )}

        {(node.kind === "send" || node.kind === "survey") && stats && (
          <NodeStats
            items={[
              { label: "Sent", value: stats.sent },
              { label: "Opened", value: stats.opened, tone: "var(--color-series-1)" },
              { label: "Dropped", value: stats.dropped, muted: true },
            ]}
          />
        )}
        {node.kind === "delay" && (
          <NodeStats items={[{ label: "Waiting", value: waiting }]} />
        )}
        {node.kind === "condition" && (
          <NodeStats items={[{ label: "Waiting here", value: waiting }]} />
        )}
      </div>
    </div>
  );
}

function titleFor(
  node: AutomationNode,
  brokerNames?: Record<string, string>,
): string {
  if (node.label) return node.label;
  if (node.kind === "delay") {
    return node.days === 1 ? "Wait 1 day" : `Wait ${node.days ?? 0} days`;
  }
  if (node.kind === "condition") {
    if (node.condition) {
      return describeCondition(node.condition, { brokers: brokerNames });
    }
    return node.check === "clicked" ? "Clicked the link?" : "Opened the email?";
  }
  if (node.kind === "split") return "Split the contacts";
  if (node.kind === "survey") return "Ask for feedback";
  return node.id;
}

function NodeStats({
  items,
}: {
  items: Array<{ label: string; value: number; tone?: string; muted?: boolean }>;
}) {
  return (
    <div className="mt-2.5 flex gap-5 border-t border-hairline pt-2">
      {items.map((item) => (
        <div key={item.label}>
          <div
            className="text-[10px] font-bold uppercase text-ink-faint"
            style={{ letterSpacing: "0.1em" }}
          >
            {item.label}
          </div>
          <div
            className="text-[15px] font-semibold tabular-nums"
            style={{
              color: item.muted
                ? "var(--color-ink-zero)"
                : (item.tone ?? "var(--color-ink)"),
            }}
          >
            {item.value}
          </div>
        </div>
      ))}
    </div>
  );
}
