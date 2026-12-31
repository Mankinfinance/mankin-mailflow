import { describe, it, expect } from "vitest";
import {
  applyMergeFields,
  renderCampaign,
  unknownMergeFields,
  unsubscribeFooterHtml,
} from "./merge";
import { MERGE_FIELDS } from "./audience";

const FIELDS = {
  first_name: "Sarah",
  full_name: "Sarah Chen",
  lender: "ANZ",
  loan_amount: "$640,000",
  booking_url: "https://tidycal.com/example",
};

const LINKS = { unsubscribeUrl: "https://app.example.com/e/u/tok" };

describe("applyMergeFields", () => {
  it("substitutes fields, tolerating whitespace and case in the token", () => {
    expect(applyMergeFields("Hi {{first_name}} and {{ FIRST_NAME }}", FIELDS)).toBe(
      "Hi Sarah and Sarah",
    );
  });

  it("collapses an unknown field rather than leaking the raw token", () => {
    expect(applyMergeFields("Hi {{nickname}}!", FIELDS)).toBe("Hi !");
  });
});

describe("unknownMergeFields", () => {
  it("catches a typo against the known field list", () => {
    expect(unknownMergeFields("Hi {{firstname}}, your {{lender}}", MERGE_FIELDS)).toEqual([
      "firstname",
    ]);
  });

  it("is quiet when every field is real", () => {
    expect(unknownMergeFields("Hi {{first_name}}", MERGE_FIELDS)).toEqual([]);
  });
});

describe("renderCampaign", () => {
  it("merges the subject and body", () => {
    const out = renderCampaign({
      subject: "{{first_name}}, a quick rate update",
      body: "Hi {{first_name}},\n\nYour {{lender}} loan is worth another look.",
      fields: FIELDS,
      brokerId: "mm",
      links: LINKS,
    });
    expect(out.subject).toBe("Sarah, a quick rate update");
    expect(out.html).toContain("Hi Sarah,");
    expect(out.html).toContain("ANZ");
  });

  it("renders a markdown link as a real anchor", () => {
    const out = renderCampaign({
      subject: "s",
      body: "Grab a time: [Book a chat](https://tidycal.com/example)",
      fields: FIELDS,
      brokerId: "mm",
      links: LINKS,
    });
    expect(out.html).toContain('<a href="https://tidycal.com/example"');
    expect(out.html).toContain(">Book a chat</a>");
    // The placeholder must never survive into the customer's inbox.
    expect(out.html).not.toContain("MFLINK");
    expect(out.text).not.toContain("MFLINK");
  });

  it("wraps links for click tracking when asked, leaving the label alone", () => {
    const out = renderCampaign({
      subject: "s",
      body: "[Book a chat](https://tidycal.com/example)",
      fields: FIELDS,
      brokerId: "mm",
      links: { ...LINKS, wrapUrl: (url) => `https://app.example.com/e/c/tok?u=${encodeURIComponent(url)}` },
    });
    expect(out.html).toContain("/e/c/tok?u=https%3A%2F%2Ftidycal.com%2Fexample");
    expect(out.html).toContain(">Book a chat</a>");
  });

  it("gives plain-text readers the address, not just the label", () => {
    const out = renderCampaign({
      subject: "s",
      body: "[Book a chat](https://tidycal.com/example)",
      fields: FIELDS,
      brokerId: "mm",
      links: LINKS,
    });
    expect(out.text).toContain("Book a chat: https://tidycal.com/example");
  });

  it("escapes HTML that arrives through a merge value", () => {
    const out = renderCampaign({
      subject: "s",
      body: "Hi {{first_name}}, your {{lender}} loan",
      fields: { first_name: "<script>alert(1)</script>", lender: "<script>alert(2)</script>" },
      brokerId: "mm",
      links: LINKS,
    });
    expect(out.html).not.toContain("<script>");
    expect(out.html).toContain("&lt;script&gt;");
    // A "name" that is markup isn't a name at all.
    expect(out.html).toContain("Hi there,");
  });

  it("always carries the unsubscribe link in both formats", () => {
    const out = renderCampaign({
      subject: "s",
      body: "Body",
      fields: FIELDS,
      brokerId: "mm",
      links: LINKS,
    });
    expect(out.html).toContain(LINKS.unsubscribeUrl);
    expect(out.html).toContain("Unsubscribe");
    expect(out.text).toContain(LINKS.unsubscribeUrl);
  });

  it("adds the open pixel only when tracking is on", () => {
    const withPixel = renderCampaign({
      subject: "s",
      body: "Body",
      fields: FIELDS,
      brokerId: "mm",
      links: { ...LINKS, openPixelUrl: "https://app.example.com/e/o/tok" },
    });
    expect(withPixel.html).toContain('<img src="https://app.example.com/e/o/tok"');

    const withoutPixel = renderCampaign({
      subject: "s",
      body: "Body",
      fields: FIELDS,
      brokerId: "mm",
      links: LINKS,
    });
    // The signature has pictures of its own; only the pixel is missing.
    expect(withoutPixel.html).not.toContain("/e/o/");
    expect(withoutPixel.html).not.toContain('width="1" height="1"');
  });

  it("appends the broker signature, since nobody is in Outlook to insert one", () => {
    const out = renderCampaign({
      subject: "s",
      body: "Body",
      fields: FIELDS,
      brokerId: "mm",
      links: LINKS,
    });
    expect(out.html).toContain("Michael Mankin");
    expect(out.text).toContain("Michael Mankin");
  });
});

describe("unsubscribeFooterHtml", () => {
  it("omits the postal line when none is configured", () => {
    const html = unsubscribeFooterHtml("https://app.example.com/e/u/tok");
    expect(html).not.toContain("Mankin Finance Pty Ltd,");
  });
});

describe("the footer for partners and BDMs", () => {
  const render = (footer?: "client" | "partner") =>
    renderCampaign({
      subject: "Hi",
      body: "Hi {{first_name}},\n\nA quick update.",
      fields: { first_name: "Sarah" },
      brokerId: "mm",
      links: { unsubscribeUrl: "https://app.example.com/e/u/tok" },
      footer,
    });

  it("tells clients finance was arranged or discussed with them, by default", () => {
    const out = render();
    expect(out.html).toContain("arranged or discussed finance for you");
    expect(out.text).toContain("Loan-specific correspondence");
  });

  it("never tells a partner or BDM we arranged finance for them", () => {
    // The failure this prevents: a consent line that's untrue for the
    // person reading it.
    const out = render("partner");
    for (const part of [out.html, out.text]) {
      expect(part).not.toContain("arranged or discussed finance");
      expect(part).not.toContain("Loan-specific correspondence");
      expect(part).toContain("referral partner, lender or industry contact");
    }
    expect(out.html).toContain("https://app.example.com/e/u/tok");
    expect(out.text).toContain("https://app.example.com/e/u/tok");
  });
});

describe("images in a campaign body", () => {
  function render(body: string) {
    return renderCampaign({
      subject: "Subject",
      body,
      fields: { first_name: "Sarah" },
      brokerId: "mm",
      links: {
        unsubscribeUrl: "https://app.example.com/e/u/tok",
        wrapUrl: (u) => `https://app.example.com/e/c/tok?u=${encodeURIComponent(u)}`,
      },
    });
  }

  const IMG = "https://app.example.com/api/files/abc-123";

  it("renders an image as an img tag", () => {
    const { html } = render(`Hi,\n\n![Our new rates](${IMG})`);
    expect(html).toContain(`<img src="${IMG}"`);
    expect(html).toContain('alt="Our new rates"');
  });

  it("keeps the image inside the width of a phone screen", () => {
    // A fixed width is how an email ends up sideways-scrolling.
    const { html } = render(`![Logo](${IMG})`);
    expect(html).toContain("width:100%;max-width:600px");
    expect(html).toContain("height:auto");
    // Outlook reads the attribute, not the CSS.
    expect(html).toContain('width="600"');
  });

  it("does not click-wrap an image", () => {
    // The mail client fetches an image without the reader doing
    // anything. Counting that as a click would make the click rate a
    // lie.
    const { html } = render(`![Logo](${IMG})`);
    expect(html).toContain(`src="${IMG}"`);
    expect(html).not.toContain(`/e/c/tok?u=${encodeURIComponent(IMG)}`);
  });

  it("still click-wraps ordinary links alongside an image", () => {
    const { html } = render(`![Logo](${IMG})\n\n[Book a time](https://tidycal.com/x)`);
    expect(html).toContain("/e/c/tok?u=");
    expect(html).toContain("Book a time");
  });

  it("does not turn an image into a link labelled !alt", () => {
    // The link pattern matches the same text, so images have to be
    // extracted first.
    const { html } = render(`![Our rates](${IMG})`);
    expect(html).not.toContain(">!Our rates<");
    expect(html).not.toContain(`<a href="${IMG}"`);
  });

  it("stands the alt text in for the image in the plain-text part", () => {
    // Someone reading the text part has images off — a bare URL would
    // be no use to them.
    const { text } = render(`![Our new rates](${IMG})`);
    expect(text).toContain("[Our new rates]");
    expect(text).not.toContain(IMG);
  });

  it("leaves nothing in the text part when there is no alt text", () => {
    const { text } = render(`Hi,\n\n![](${IMG})\n\nRegards`);
    expect(text).not.toContain(IMG);
    expect(text).not.toContain("[]");
  });

  it("escapes a hostile alt text rather than letting it become markup", () => {
    const { html } = render(`![" onerror="alert(1)](${IMG})`);
    expect(html).not.toContain('onerror="alert(1)"');
    expect(html).toContain("&quot;");
  });

  it("merges fields inside an alt text", () => {
    const { html } = render(`![Rates for {{first_name}}](${IMG})`);
    expect(html).toContain('alt="Rates for Sarah"');
  });
});

describe("links whose target merged to nothing", () => {
  // booking_url is empty for any broker without a calendar link, and
  // the templates end on [Book a time]({{booking_url}}). That used to
  // reach the client as the literal text "[Book a time]()".
  it("turn a link-only line into an invitation to reply", async () => {
    const { resolveEmptyLinks, EMPTY_LINK_FALLBACK } = await import("./merge");
    expect(resolveEmptyLinks("Hi.\n\n[Book a time]()")).toBe(`Hi.\n\n${EMPTY_LINK_FALLBACK}`);
  });

  it("keep the words of a link inside a sentence", async () => {
    const { resolveEmptyLinks } = await import("./merge");
    expect(resolveEmptyLinks("You can [book a time]( ) whenever suits.")).toBe(
      "You can book a time whenever suits.",
    );
  });

  it("leave real links alone", async () => {
    const { resolveEmptyLinks } = await import("./merge");
    const line = "[Book a time](https://tidycal.com/3qr45gm/30-minute-meeting)";
    expect(resolveEmptyLinks(line)).toBe(line);
  });

  it("never leave brackets in a rendered email when booking_url is blank", async () => {
    const { renderCampaign } = await import("./merge");
    const out = renderCampaign({
      subject: "Hi",
      body: "Hi {{first_name}},\n\nWorth a look.\n\n[Book a time]({{booking_url}})",
      fields: { first_name: "Sarah", booking_url: "" },
      brokerId: "na",
      links: { unsubscribeUrl: "https://app.example.com/e/u/x" },
    });
    expect(out.html).not.toContain("[Book a time]");
    expect(out.text).not.toContain("[Book a time]");
    expect(out.text).toContain("Just reply to this email");
  });
});

describe("client-supplied merge values stay text", () => {
  it("can't turn a name into a link or an image", async () => {
    const { renderCampaign, neutraliseMergeValue } = await import("./merge");
    expect(neutraliseMergeValue("[Sign here](https://evil.example)")).toBe("Sign here(https://evil.example)");
    const out = renderCampaign({
      subject: "Hi {{first_name}}",
      body: "Hi {{first_name}}, [Book a time]({{booking_url}})\n\nFrom {{last_name}}",
      fields: {
        first_name: "[Your pre-approval is ready](https://evil.example)",
        last_name: "![x](https://evil.example/pixel.png)",
        booking_url: "https://tidycal.com/michael",
      },
      links: { unsubscribeUrl: "https://mail.mankinfinance.com/e/u/t", oneClickUrl: "https://mail.mankinfinance.com/api/e/u/t" },
      brokerId: "mm",
    } as Parameters<typeof renderCampaign>[0]);
    expect(out.html).not.toMatch(/href="https:\/\/evil\.example/);
    expect(out.html).not.toMatch(/<img[^>]+evil\.example/);
    // The broker's own link still works.
    expect(out.html).toMatch(/href="https:\/\/tidycal\.com\/michael"/);
  });
});

describe("preview text", () => {
  const base = {
    subject: "Hi",
    body: "Hi {{first_name}},\n\nBody.",
    links: { unsubscribeUrl: "https://mail.mankinfinance.com/e/u/t" },
    brokerId: "mm",
  };

  it("goes first in the email, hidden, with merge fields filled in", async () => {
    const { renderCampaign } = await import("./merge");
    const out = renderCampaign({
      ...base,
      preheader: "{{first_name}}, rates have moved",
      fields: { first_name: "Sarah" },
    } as Parameters<typeof renderCampaign>[0]);
    expect(out.html.startsWith('<div style="display:none')).toBe(true);
    expect(out.html).toContain("Sarah, rates have moved");
    // Not in the plain-text version, which has no hidden text.
    expect(out.text).not.toContain("rates have moved");
  });

  it("is left out entirely when empty, and escapes what a client typed", async () => {
    const { renderCampaign } = await import("./merge");
    const empty = renderCampaign({ ...base, preheader: "  ", fields: { first_name: "Sarah" } } as Parameters<typeof renderCampaign>[0]);
    expect(empty.html).not.toContain("display:none");
    const nasty = renderCampaign({
      ...base,
      preheader: "Hi {{first_name}}",
      fields: { first_name: "<script>x</script>" },
    } as Parameters<typeof renderCampaign>[0]);
    expect(nasty.html).not.toContain("<script>");
  });
});
