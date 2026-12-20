import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./graph-token", () => ({ getGraphAppToken: async () => "token" }));
delete process.env.MOCK_OUTLOOK_SEND;

const { listRecentMessages, searchMessagesBySubject, OutlookReadError } =
  await import("./outlook-read");

const msg = (i: number, hoursAgo = 1) => ({
  id: `m${i}`,
  subject: `RE: Holiday ${i}`,
  receivedDateTime: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  from: { emailAddress: { address: `c${i}@example.com` } },
  body: { content: "Thanks" },
});

let calls: string[] = [];
function graph(handler: (url: string) => { status?: number; body?: unknown }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      const r = handler(url);
      return new Response(JSON.stringify(r.body ?? {}), {
        status: r.status ?? 200,
      });
    }),
  );
}

beforeEach(() => {
  calls = [];
});
afterEach(() => vi.unstubAllGlobals());

describe("listRecentMessages", () => {
  it("reads Inbox and Junk, never the whole mailbox, and follows every page", async () => {
    graph((url) => {
      if (url.includes("/mailFolders/inbox/") && !url.includes("page=2"))
        return {
          body: {
            value: [msg(1), msg(2)],
            "@odata.nextLink": "https://graph.microsoft.com/next?page=2",
          },
        };
      if (url.includes("page=2")) return { body: { value: [msg(3)] } };
      return { body: { value: [msg(4)] } };
    });
    const got = await listRecentMessages({
      mailbox: "michael@mankinfinance.com",
      since: new Date(Date.now() - 86_400_000),
    });
    expect(got.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(calls[0]).toContain(
      "/users/michael%40mankinfinance.com/mailFolders/inbox/messages?$filter=",
    );
    expect(
      calls.some((u) => u.includes("/mailFolders/junkemail/messages")),
    ).toBe(true);
    expect(calls.some((u) => /\/users\/[^/]+\/messages/.test(u))).toBe(false);
  });

  it("says when Mail.Read hasn't been granted", async () => {
    graph(() => ({ status: 403, body: { error: "Forbidden" } }));
    const err = await listRecentMessages({
      mailbox: "m@x.com",
      since: new Date(),
    }).catch((e) => e);
    expect(err).toBeInstanceOf(OutlookReadError);
    expect(err.needsConsent).toBe(true);
  });
});

describe("searchMessagesBySubject", () => {
  it("searches both folders and drops anything older than the campaign", async () => {
    graph((url) => ({
      body: { value: url.includes("inbox") ? [msg(1), msg(2, 500)] : [msg(3)] },
    }));
    const got = await searchMessagesBySubject({
      mailbox: "m@x.com",
      words: "Merry Christmas",
      since: new Date(Date.now() - 48 * 3_600_000),
    });
    expect(got.map((m) => m.id)).toEqual(["m1", "m3"]);
    expect(decodeURIComponent(calls[0])).toContain(
      '$search="subject:Merry Christmas"',
    );
  });

  it("falls back to reading by date if Graph refuses the search", async () => {
    graph((url) =>
      url.includes("$search") ? { status: 400 } : { body: { value: [msg(9)] } },
    );
    const got = await searchMessagesBySubject({
      mailbox: "m@x.com",
      words: "x",
      since: new Date(Date.now() - 86_400_000),
    });
    expect(got.map((m) => m.id)).toEqual(["m9", "m9"]);
    expect(calls.some((u) => u.includes("$filter="))).toBe(true);
  });
});
