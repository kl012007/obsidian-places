import { readCoordinates } from "./geo";
import type { Properties } from "./place";
import { type Category, DEFAULTS, type PlaceList, type Settings } from "./settings-data";

/** The pieces that are compared and sent between devices: each place's note, and the lists and categories. Nothing in here needs Obsidian. */

export interface NoteUnit {
  /** Where the note is in the vault. */
  path: string;
  props: Properties;
  /** Everything after the properties. */
  body: string;
}
export type SetupUnit = Pick<Settings, "lists" | "categories">;
export type Unit = NoteUnit | SetupUnit;

/** The path in lower case, as many systems don't tell "Bar.md" and "bar.md" apart. */
export type Key = string;
export const SETUP: Key = "#setup";
export const keyFor = (path: string): Key => path.normalize("NFC").toLowerCase();

/** What both devices had when they were last the same. Of a note only checksums are kept, so it stays small. */
export type Base = { sum: string; path: string; props: Record<string, string>; body: string } | { sum: string; setup: SetupUnit };

export function hash(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const isNote = (unit: Unit): unit is NoteUnit => "path" in unit;
const sorted = (props: Properties): [string, unknown][] => Object.entries(props).sort(([a], [b]) => (a < b ? -1 : 1));

/** Of what is in a note, wherever it is. A new file name can take the property "name" away, so that doesn't count. */
export const contentSum = (unit: NoteUnit): string => hash(JSON.stringify([sorted(unit.props).filter(([k]) => k !== "name"), unit.body]));
/** Doesn't depend on the order of the properties. */
export const sumOf = (unit: Unit): string => hash(JSON.stringify(isNote(unit) ? [unit.path.normalize("NFC"), sorted(unit.props), unit.body] : [unit.lists, unit.categories]));

const prints = (props: Properties): Record<string, string> => Object.fromEntries(Object.entries(props).map(([k, v]) => [k, hash(JSON.stringify(v))]));
export const baseOf = (unit: Unit): Base => (isNote(unit) ? { sum: sumOf(unit), path: unit.path, props: prints(unit.props), body: hash(unit.body) } : { sum: sumOf(unit), setup: unit });

// Notes as text

const HEAD = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Null if this isn't a place. */
export function readNote(path: string, text: string, parseYaml: (yaml: string) => unknown): NoteUnit | null {
  const head = HEAD.exec(text);
  if (!head) return null;
  let props: unknown;
  try {
    props = JSON.parse(JSON.stringify(parseYaml(head[1])));
  } catch {
    return null;
  }
  return checkNote({ path, props, body: text.slice(head[0].length).replace(/\r\n/g, "\n") });
}

/** `order` are the properties that the note has now, so that they stay where they are. */
export function writeNote(unit: NoteUnit, stringifyYaml: (value: unknown) => string, order: Properties = {}): string {
  const keys = [...new Set([...Object.keys(order), ...Object.keys(unit.props)])].filter((k) => k in unit.props);
  return `---\n${stringifyYaml(Object.fromEntries(keys.map((k) => [k, unit.props[k]]))).trimEnd()}\n---\n${unit.body}`;
}

// What comes from another device is checked before anything is done with it.

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const word = (x: unknown): string => (typeof x === "string" ? x.trim().slice(0, 100) : "");

/** Only notes inside of the vault, and none in a hidden folder such as Obsidian's own. */
const isPath = (x: unknown): x is string => typeof x === "string" && x.length < 500 && /\.md$/i.test(x) && !/[\\\u0000-\u001f]/.test(x) && x.split("/").every((part) => part.trim() && !part.startsWith("."));

function checkNote(value: Record<string, unknown>): NoteUnit | null {
  const { path, props, body } = value;
  if (!isPath(path) || !isObject(props) || typeof body !== "string" || body.length > 2_000_000 || !readCoordinates(props.coordinates)) return null;
  return { path, props, body };
}

function checkSetup(value: Record<string, unknown>): SetupUnit | null {
  if (!Array.isArray(value.lists) || !Array.isArray(value.categories)) return null;
  const named = (list: unknown[]) => list.slice(0, 200).filter(isObject).filter((x) => word(x.name));
  const lists = named(value.lists).map((l): PlaceList => ({ name: word(l.name), color: /^#[0-9a-f]{6}$/i.test(String(l.color)) ? String(l.color) : "#7d8590", visited: l.visited === true }));
  const categories = named(value.categories).map((c): Category => ({
    id: word(c.id),
    name: word(c.name),
    icon: /^[a-z0-9-]+$/.test(word(c.icon)) ? word(c.icon) : "map-pin",
    criteria: named(Array.isArray(c.criteria) ? c.criteria : []).map((r) => ({ name: word(r.name), weight: typeof r.weight === "number" && r.weight > 0 && r.weight <= 10 ? r.weight : 1 })),
  }));
  return lists.length && categories.length ? { lists, categories } : null;
}

export function checkUnit(key: Key, value: unknown): Unit | null {
  if (!isObject(value)) return null;
  if (key === SETUP) return checkSetup(value);
  const note = checkNote(value);
  return note && keyFor(note.path) === key ? note : null;
}

// Putting together what two devices changed

/** Whoever changed it wins. If both did, `both` decides. `base` is undefined if it isn't known. */
function choose<T>(base: string | undefined, mine: T, theirs: T, print: (x: T) => string, both: () => T): T {
  const [m, t] = [print(mine), print(theirs)];
  if (m === t || t === base) return mine;
  return m === base ? theirs : both();
}

/**
 * Two texts that were both changed. What is the same at the start and the end stays, and what differs in between is kept
 * from both, so that nothing that someone wrote gets lost.
 */
export function mergeText(newer: string, older: string): string {
  const [a, b] = [newer.split("\n"), older.split("\n")];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const within = (small: string[], large: string[]) => {
    let i = 0;
    for (const line of large) if (line === small[i]) i++;
    return i === small.length;
  };
  const middle = within(y, x) ? x : within(x, y) ? y : [...x, ...y];
  return [...a.slice(0, start), ...middle, ...a.slice(a.length - end)].join("\n");
}

function mergeNotes(base: Extract<Base, { path: string }> | undefined, mine: NoteUnit, theirs: NoteUnit, theirsNewer: boolean): NoteUnit {
  const props: Properties = {};
  for (const k of new Set([...Object.keys(mine.props), ...Object.keys(theirs.props)])) {
    const value = choose(base && (base.props[k] ?? ""), mine.props[k], theirs.props[k], (x) => (x === undefined ? "" : hash(JSON.stringify(x))), () => {
      const [m, t] = [mine.props[k], theirs.props[k]];
      if (m === undefined || t === undefined) return m ?? t;
      // Visits and tags from both.
      if (Array.isArray(m) && Array.isArray(t)) return [...new Map([...m, ...t].map((x) => [JSON.stringify(x), x] as const)).values()];
      return theirsNewer ? t : m;
    });
    if (value !== undefined) props[k] = value;
  }
  const same = (x: string) => x;
  return {
    path: choose(base?.path, mine.path, theirs.path, same, () => (theirsNewer ? theirs.path : mine.path)),
    props,
    body: choose(base?.body, mine.body, theirs.body, hash, () => (theirsNewer ? mergeText(theirs.body, mine.body) : mergeText(mine.body, theirs.body))),
  };
}

/** Lists or categories, by their names. */
function mergeNamed<T extends { name: string }>(base: T[], mine: T[], theirs: T[], theirsNewer: boolean): T[] {
  const find = (list: T[], x: T) => list.find((y) => y.name.toLowerCase() === x.name.toLowerCase());
  const out: T[] = [];
  for (const x of [...mine, ...theirs.filter((t) => !find(mine, t))]) {
    const [b, m, t] = [find(base, x), find(mine, x), find(theirs, x)];
    const kept = choose(b && JSON.stringify(b), m, t, (y) => (y ? JSON.stringify(y) : ""), () => (m && t ? (theirsNewer ? t : m) : (m ?? t)));
    if (kept) out.push(kept);
  }
  return out.length ? out : mine;
}

export function merge(base: Base | undefined, mine: Unit, theirs: Unit, theirsNewer: boolean): Unit {
  if (isNote(mine) && isNote(theirs)) return mergeNotes(base && "path" in base ? base : undefined, mine, theirs, theirsNewer);
  if (isNote(mine) || isNote(theirs)) return mine;
  // Before the first time, both started with the original ones.
  const before = base && "setup" in base ? base.setup : DEFAULTS();
  return { lists: mergeNamed(before.lists, mine.lists, theirs.lists, theirsNewer), categories: mergeNamed(before.categories, mine.categories, theirs.categories, theirsNewer) };
}
