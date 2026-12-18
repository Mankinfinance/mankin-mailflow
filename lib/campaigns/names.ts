/**
 * The name in "Hi {{first_name}},", from whatever the loan book, the
 * pipeline, a form or an import holds.
 *
 * One rule for every source, so a client is greeted the same way by a
 * campaign, a sequence and a test:
 *  - "Chen, Sarah" and "Sarah Chen" give "Sarah"
 *  - couples give both: "Sarah & Tom Reilly" and "Sarah Chen and Tom
 *    Reilly" give "Sarah and Tom"
 *  - SHOUTED or lower-case names are tidied: "SARAH" gives "Sarah",
 *    "o'brien" gives "O'Brien", "mary-jane" gives "Mary-Jane";
 *    mixed case is left as typed ("DeAnn", "McKenzie")
 *  - titles are skipped: "Mr John Smith" gives "John"
 *  - a company, trust or fund, an email address, or nothing usable
 *    gives "there", so the email reads "Hi there," and never "Hi ,"
 *
 * Pure.
 */

export const NO_NAME = "there";

const TITLES = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "prof", "sir", "rev", "master"]);
const ENTITY =
  /\b(pty|ltd|limited|trust|trustee|trustees|holdings|superannuation|super\s+fund|smsf|nominees|investments|group|inc|corp|corporation|company|co\.)\b/i;

/** "SARAH" -> "Sarah", "o'brien" -> "O'Brien"; "DeAnn" stays as typed. */
export function tidyCase(word: string): string {
  const letters = word.replace(/[^A-Za-z]/g, "");
  const shouted = letters.length > 1 && letters === letters.toUpperCase();
  const quiet = letters.length > 0 && letters === letters.toLowerCase();
  if (!shouted && !quiet) return word;
  return word
    .toLowerCase()
    .replace(/(^|[-'\u2019])([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase());
}

/** The first name of one person's name, or "" if there isn't one. */
function firstOf(person: string): string {
  const words = person
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  while (words.length > 1 && TITLES.has(words[0].toLowerCase().replace(/\.$/, ""))) {
    words.shift();
  }
  const first = words[0] ?? "";
  // A first name has at least two letters: not "-", "123" or an initial ("Hi J,").
  if (first.replace(/[^\p{L}]/gu, "").length < 2 || TITLES.has(first.toLowerCase().replace(/\.$/, ""))) {
    return "";
  }
  return tidyCase(first.replace(/[.,;:]+$/, ""));
}

function splitPeople(name: string): string[] {
  return name
    .split(/\s+(?:and)\s+|\s*&\s*|\s*\+\s*|\s*\/\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
}

function joinWithAnd(items: string[]): string {
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function greetingName(raw: string | null | undefined): string {
  let name = (raw ?? "").trim();
  if (!name || name.includes("@") || ENTITY.test(name)) return NO_NAME;

  if (/^n\/?a$/i.test(name)) return NO_NAME;

  /* "Last, First" and "Reilly, Sarah & Tom": the part after the comma.
     But "Ann, Bob and Cara Lee" is a list, told apart by the surname
     on its last person. */
  const commas = name.split(",").length - 1;
  if (commas === 1) {
    const after = name.slice(name.indexOf(",") + 1).trim();
    const lastPerson = splitPeople(after).pop() ?? "";
    const isList = splitPeople(after).length > 1 && lastPerson.split(/\s+/).length > 1;
    if (after && !isList) name = after;
  }

  const people = splitPeople(name.replace(/,/g, " & "));
  const firsts = [...new Set(people.map(firstOf).filter(Boolean))];
  if (firsts.length === 0) return NO_NAME;
  return joinWithAnd(firsts.slice(0, 4));
}

/**
 * The greeting for a deal: every applicant when the deal lists them
 * ("Sarah and Tom"), otherwise whatever the deal's name gives.
 */
export function dealGreetingName(deal: {
  name: string;
  applicants?: Array<{ name: string }>;
}): string {
  const applicants = (deal.applicants ?? [])
    .map((a) => greetingName(a?.name))
    .filter((n) => n !== NO_NAME);
  const unique = [...new Set(applicants)];
  if (unique.length >= 2) return joinWithAnd(unique.slice(0, 4));
  return greetingName(deal.name);
}
