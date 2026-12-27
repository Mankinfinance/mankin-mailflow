import "server-only";
import { getSalestrekkerClient } from "@/lib/clients/salestrekker";
import { listSettlements } from "@/lib/settlements-store";
import { repos } from "@/lib/db/repos";
import { dealGreetingName, greetingName } from "@/lib/campaigns/names";
import type { HealthRecord } from "./health";

/**
 * Every client record Mailflow could send to, as the data health check
 * reads them: the loan book, each applicant on a pipeline deal (a second
 * borrower's address is where typos hide), and your own list.
 *
 * `onlyBroker` limits it to one broker's clients, for someone given
 * Mailflow on its own.
 */
export async function healthRecords(onlyBroker?: string): Promise<{ records: HealthRecord[]; noEmail: number }> {
  const [settlements, deals, contacts, suppressions] = await Promise.all([
    listSettlements(),
    getSalestrekkerClient().listDeals(),
    repos().marketingContact.list(),
    repos().campaign.listSuppressions(5000),
  ]);
  const status = new Map(
    suppressions.map((s) => [s.email.toLowerCase(), s.reason === "bounce" ? ("bounced" as const) : ("unsubscribed" as const)]),
  );
  const records: HealthRecord[] = [];
  let noEmail = 0;
  const mine = (brokerId: string | null | undefined) => !onlyBroker || brokerId === onlyBroker;

  for (const s of settlements) {
    if (!mine(s.brokerId)) continue;
    if (!s.email?.trim()) {
      noEmail += 1;
      continue;
    }
    records.push({
      source: "settlements",
      id: s.id,
      name: s.clientName,
      email: s.email.trim().toLowerCase(),
      greeting: greetingName(s.clientName),
      brokerId: s.brokerId ?? "",
      status: status.get(s.email.trim().toLowerCase()) ?? "active",
    });
  }

  for (const d of deals) {
    if (!mine(d.brokerId)) continue;
    if (!d.email?.trim()) noEmail += 1;
    else {
      records.push({
        source: "deals",
        id: d.id,
        name: d.name,
        email: d.email.trim().toLowerCase(),
        greeting: dealGreetingName(d),
        brokerId: d.brokerId ?? "",
        status: status.get(d.email.trim().toLowerCase()) ?? "active",
      });
    }
    /* The second and later applicants, who have their own addresses. */
    for (const [i, a] of (d.applicants ?? []).entries()) {
      const email = a.email?.trim().toLowerCase();
      if (i === 0 || !email || email === d.email?.trim().toLowerCase()) continue;
      records.push({
        source: "deals",
        id: `${d.id}#applicant-${i + 1}`,
        name: a.name,
        email,
        greeting: greetingName(a.name),
        brokerId: d.brokerId ?? "",
        status: status.get(email) ?? "active",
      });
    }
  }

  for (const c of contacts) {
    if (!mine(c.brokerId)) continue;
    records.push({
      source: "contacts",
      id: c.email,
      name: c.name,
      email: c.email.toLowerCase(),
      greeting: greetingName(c.name),
      brokerId: c.brokerId,
      status: status.get(c.email.toLowerCase()) ?? "active",
    });
  }
  return { records, noEmail };
}
