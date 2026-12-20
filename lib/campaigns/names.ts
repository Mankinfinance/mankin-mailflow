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
const PLACEHOLDERS = new Set([
  "tbc", "tba", "unknown", "test", "client", "customer", "applicant", "borrower",
  "none", "nil", "null", "undefined", "na", "n", "name", "first", "firstname", "contact",
]);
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
  let titled = false;
  while (words.length > 1 && TITLES.has(words[0].toLowerCase().replace(/\.$/, ""))) {
    words.shift();
    titled = true;
  }
  // "Mrs Smith": what follows a title on its own is a surname.
  if (titled && words.length === 1) return "";
  const first = words[0] ?? "";
  /* A first name is a word: at least two letters, and nothing but
     letters, hyphens and apostrophes. Not "-", "123", an initial
     ("Hi J,"), a code from another system ("B520:b559") or a
     placeholder ("TBC", "Client"). */
  const bare = first.replace(/[.,;:]+$/, "");
  if (
    bare.replace(/[^\p{L}]/gu, "").length < 2 ||
    !/^[\p{L}][\p{L}'\u2019-]*$/u.test(bare) ||
    TITLES.has(bare.toLowerCase()) ||
    PLACEHOLDERS.has(bare.toLowerCase())
  ) {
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
  const all = people.map(firstOf);
  /* One person in a couple with no usable name ("Kadija and B520:b559")
     is very likely the one whose inbox this is, so greeting only the
     other would greet the wrong person. */
  if (all.some((f) => !f)) return NO_NAME;
  const firsts = [...new Set(all)];
  if (firsts.length === 0) return NO_NAME;
  return joinWithAnd(firsts.slice(0, 4));
}

/**
 * Check a greeting that was worked out earlier, at the moment the email
 * is built. A campaign freezes its recipients' names when it starts, so
 * this is what lets a better rule reach emails already in the queue.
 * "there" stays "there"; anything else goes through greetingName.
 */
export function checkedGreeting(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  if (!v || v.toLowerCase() === NO_NAME) return NO_NAME;
  return greetingName(v);
}

/**
 * The greeting for a deal: every applicant when the deal lists them
 * ("Sarah and Tom"), otherwise whatever the deal's name gives.
 */
export function dealGreetingName(deal: {
  name: string;
  applicants?: Array<{ name: string }>;
}): string {
  const listed = (deal.applicants ?? []).filter((a) => a?.name?.trim());
  if (listed.length >= 2) {
    const names = listed.map((a) => greetingName(a.name));
    // One applicant unnamed: they may well be the one whose inbox it is.
    if (names.includes(NO_NAME)) return NO_NAME;
    return joinWithAnd([...new Set(names)].slice(0, 4));
  }
  return greetingName(deal.name);
}

/* ---------------------------------------------------------------- */
/* Names to check before sending                                     */
/* ---------------------------------------------------------------- */

export interface NameIssue {
  /** "fix": they'll get "Hi there". "check": a name we'll use but
   *  that may not be their first name. */
  severity: "fix" | "check";
  reason: string;
}

/**
 * What, if anything, is wrong with the name a recipient will be
 * greeted by: raw is the name on their record, greeting what
 * greetingName made of it.
 */
export function nameIssue(raw: string | null | undefined, greeting: string): NameIssue | null {
  const name = (raw ?? "").trim();
  if (greeting === NO_NAME) {
    let reason = "No usable first name";
    if (!name) reason = "No name on file";
    else if (name.includes("@")) reason = "An email address where the name should be";
    else if (ENTITY.test(name)) reason = "A company, trust or fund name";
    else if (/\d|[:#_=<>{}[\]|\\]/.test(name)) reason = "A code or symbols in the name";
    else if (/\s+(?:and)\s+|&|\+|\//i.test(name)) reason = "One person in a couple has no usable name";
    else if (/^(mr|mrs|ms|miss|dr)\.?\s+\S+$/i.test(name)) reason = "A title and surname only";
    else if (PLACEHOLDERS.has(name.toLowerCase())) reason = "A placeholder, not a name";
    return { severity: "fix", reason };
  }
  if (name && !/[\s,]/.test(name)) {
    return { severity: "check", reason: "Only one name on file: check it's their first name, not their surname" };
  }
  if (/(aa|ii|uu)$/i.test(greeting)) {
    return { severity: "check", reason: "An unusual spelling: check for a typo" };
  }
  return null;
}
