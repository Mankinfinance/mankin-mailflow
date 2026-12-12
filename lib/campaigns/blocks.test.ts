import { describe, it, expect } from "vitest";
import {
  emptyBlock,
  parseBody,
  serializeBlocks,
  usableUrl,
  type Block,
} from "./blocks";
import { renderCampaign } from "./merge";
import { BUILT_IN_TEMPLATES } from "@/lib/templates/types";
import { AUTOMATION_TEMPLATES } from "@/lib/automations/types";

const strip = (blocks: Block[]) => blocks.map(({ id: _id, ...rest }) => (void _id, rest));

function render(body: string, fields: Record<string, string> = {}) {
  return renderCampaign({
    subject: "s",
    body,
    fields: { first_name: "Sarah", booking_url: "https://cal.example/m", ...fields },
    brokerId: "mm",
    links: {
      unsubscribeUrl: "https://app.example/e/u/t",
      wrapUrl: (u: string) => `https://app.example/e/c/t?u=${encodeURIComponent(u)}`,
    },
    postalAddress: "",
  });
}

describe("parseBody", () => {
  it("recognises each block", () => {
    const body = [
      "Hi {{first_name}},\nsecond line",
      "# Rates are moving",
      "[Book a call]({{booking_url}}) {button}",
      "![Our team](https://example.com/team.png)",
      "- one\n- two",
      "---",
    ].join("\n\n");
    expect(strip(parseBody(body))).toEqual([
      { kind: "text", text: "Hi {{first_name}},\nsecond line" },
      { kind: "heading", text: "Rates are moving" },
      { kind: "button", label: "Book a call", url: "{{booking_url}}" },
      { kind: "image", alt: "Our team", url: "https://example.com/team.png" },
      { kind: "list", items: ["one", "two"] },
      { kind: "divider" },
    ]);
  });

  it("round-trips to the same markup", () => {
    const body = "Hi,\n\n# Heading\n\n[Go](https://x.example) {button}\n\n- a\n- b\n\n---\n\nBye";
    expect(serializeBlocks(parseBody(body))).toBe(body);
  });

  it("leaves every built-in template's email exactly as it renders today", () => {
    const bodies = [
      ...BUILT_IN_TEMPLATES.map((t) => t.body),
      ...AUTOMATION_TEMPLATES.flatMap((t) => t.flow.nodes.map((n) => n.body ?? "")).filter(Boolean),
    ];
    expect(bodies.length).toBeGreaterThan(10);
    for (const body of bodies) {
      const again = serializeBlocks(parseBody(body));
      expect(render(again).html, body.slice(0, 40)).toBe(render(body).html);
    }
  });

  it("shows every template's booking link as a button, and the reply line without one", () => {
    const bodies = [
      ...BUILT_IN_TEMPLATES.map((t) => t.body),
      ...AUTOMATION_TEMPLATES.flatMap((t) => t.flow.nodes.map((n) => n.body ?? "")).filter(Boolean),
    ].filter((b) => b.includes("{{booking_url}}"));
    expect(bodies.length).toBeGreaterThanOrEqual(34);
    for (const body of bodies) {
      const where = body.slice(0, 40);
      const buttons = parseBody(body).filter((b) => b.kind === "button");
      expect(buttons.map((b) => b.kind === "button" && b.url), where).toEqual(["{{booking_url}}"]);
      expect(render(body).html, where).toContain('<table role="presentation"');
      const noLink = render(body, { booking_url: "" });
      expect(noLink.html, where).not.toContain("{button}");
      expect(noLink.html, where).toContain("Just reply to this email");
      expect(noLink.text, where).not.toContain("{button}");
    }
  });
});

describe("serializeBlocks", () => {
  it("keeps a typed label from breaking the markup", () => {
    const out = serializeBlocks([
      { id: "1", kind: "button", label: "Book [now]\nplease", url: "https://x.example/a b" },
    ]);
    expect(out).toBe("[Book now please](https://x.example/ab) {button}");
  });

  it("drops an image with no picture and empty list items", () => {
    expect(
      serializeBlocks([
        emptyBlock("image"),
        { id: "2", kind: "list", items: ["one", "", "  "] },
      ]),
    ).toBe("- one");
  });
});

describe("usableUrl", () => {
  it("takes https or a merge field, and an empty button link", () => {
    expect(usableUrl("https://x.example", "button")).toBe(true);
    expect(usableUrl("{{booking_url}}", "button")).toBe(true);
    expect(usableUrl("", "button")).toBe(true);
    expect(usableUrl("", "image")).toBe(false);
    expect(usableUrl("javascript:alert(1)", "button")).toBe(false);
    expect(usableUrl("http://x.example", "image")).toBe(false);
  });
});

describe("rendering blocks", () => {
  it("draws a heading, a tracked button and a divider", () => {
    const r = render("# Rates are moving\n\n[Book a call]({{booking_url}}) {button}\n\n---");
    expect(r.html).toContain(">Rates are moving</h2>");
    expect(r.html).toContain(
      `href="https://app.example/e/c/t?u=${encodeURIComponent("https://cal.example/m")}"`,
    );
    expect(r.html).toMatch(/<td style="[^"]*background:#1c2566;[^"]*"><a [^>]*>Book a call<\/a><\/td>/);
    expect(r.html).toContain("<hr ");
    expect(r.text).toContain("RATES ARE MOVING");
    expect(r.text).toContain("Book a call: https://cal.example/m");
    expect(r.text).not.toMatch(/\n{3,}/);
  });

  it("turns a button with no link into the reply line", () => {
    const r = render("[Book a call]({{booking_url}}) {button}", { booking_url: "" });
    expect(r.html).not.toContain("<table role=\"presentation\"");
    expect(r.html).toContain("Just reply to this email");
  });

  it("can't be made into a button by someone's name", () => {
    const r = render("{{first_name}}", { first_name: "[Win](https://evil.example) {button}" });
    expect(r.html).not.toContain("evil.example\"");
    expect(r.html).not.toContain("<table role=\"presentation\"");
  });

  it("escapes what's typed into a heading or button", () => {
    const r = render('# <script>x</script>\n\n[<b>Go</b>](https://x.example) {button}');
    expect(r.html).not.toContain("<script>");
    expect(r.html).not.toContain("<b>Go</b>");
  });
});
