import "server-only";
import { cache } from "react";
import { unstable_cache, updateTag, revalidateTag } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { mailflowMembers } from "./db/schema";

/**
 * Who has Mailflow on its own, without being a LoanFlow admin.
 *
 * Stored in Mailflow's own table (mailflow_members) and managed from
 * Mailflow Settings, so LoanFlow's permissions are untouched. Read on
 * every page (the layout's access check), so cached across requests
 * like the team permissions, and busted on every change.
 *
 * Without a database (local development) the list lives in memory,
 * starting with the same two people the migration adds.
 */

export const MAILFLOW_MEMBERS_TAG = "mailflow-members";
const DEV_START = ["na", "rl"];
const devMembers = new Set<string>(DEV_START);

async function fetchMembers(): Promise<string[]> {
  if (!process.env.DATABASE_URL) return [...devMembers];
  try {
    const rows = await getDb().select({ teamId: mailflowMembers.teamId }).from(mailflowMembers);
    return rows.map((r) => r.teamId);
  } catch (err) {
    /* Table not there yet (the deploy's migration hasn't run): nobody
       extra has access, which is the safe answer. */
    if ((err as { code?: string })?.code === "42P01") return [];
    console.error("[mailflow-members] read failed", err);
    return [];
  }
}

const cachedMembers = unstable_cache(fetchMembers, ["mailflow-members-v1"], {
  tags: [MAILFLOW_MEMBERS_TAG],
  revalidate: 300,
});

/** Team ids given Mailflow on its own. */
export const listMailflowMembers = cache(async (): Promise<string[]> =>
  process.env.DATABASE_URL ? cachedMembers() : fetchMembers(),
);

function bust(): void {
  try {
    updateTag(MAILFLOW_MEMBERS_TAG);
  } catch {
    try {
      revalidateTag(MAILFLOW_MEMBERS_TAG, "max");
    } catch {
      /* no request scope */
    }
  }
}

export async function addMailflowMember(teamId: string, addedBy: string): Promise<void> {
  if (!process.env.DATABASE_URL) {
    devMembers.add(teamId);
    return;
  }
  await getDb()
    .insert(mailflowMembers)
    .values({ teamId, addedBy })
    .onConflictDoNothing({ target: mailflowMembers.teamId });
  bust();
}

export async function removeMailflowMember(teamId: string): Promise<void> {
  if (!process.env.DATABASE_URL) {
    devMembers.delete(teamId);
    return;
  }
  await getDb().delete(mailflowMembers).where(eq(mailflowMembers.teamId, teamId));
  bust();
}
