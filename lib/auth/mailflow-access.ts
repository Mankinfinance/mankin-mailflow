import "server-only";
import { currentBroker } from "@/lib/auth/current-broker";
import { mailflowRole } from "@/lib/auth/permissions";

/**
 * The check every Mailflow server action starts with.
 *
 * requireMailflow: anyone with Mailflow (admin or member).
 * requireMailflowAdmin: Settings, webhooks, exports, who has access.
 * mayActAs: a member only changes or sends what goes out under their
 * own name, so nobody can email the book as someone else.
 */

export type MailflowAuth =
  | { ok: true; brokerId: string; isAdmin: boolean }
  | { ok: false; error: string };

export async function requireMailflow(): Promise<MailflowAuth> {
  const broker = await currentBroker();
  const role = await mailflowRole(broker.id);
  if (!role) return { ok: false, error: "You don't have access to Mailflow." };
  return { ok: true, brokerId: broker.id, isAdmin: role === "admin" };
}

export async function requireMailflowAdmin(): Promise<MailflowAuth> {
  const auth = await requireMailflow();
  if (!auth.ok) return auth;
  if (!auth.isAdmin) return { ok: false, error: "Only an admin can do that." };
  return auth;
}

export const OWN_NAME_ONLY =
  "You can only change and send campaigns and sequences that go out under your own name.";

/** Whether this person may change or send something that sends as `fromBrokerId`. */
export function mayActAs(
  auth: { brokerId: string; isAdmin: boolean },
  fromBrokerId: string | null | undefined,
): boolean {
  return auth.isAdmin || fromBrokerId === auth.brokerId;
}
