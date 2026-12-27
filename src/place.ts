import { format, type LatLng, readCoordinates } from "./geo";
import { type OsmId, osmLink, readOsmId } from "./links";
import { readScore, readScores, readWeights, scoreRows, total, WEIGHTS } from "./score";
import { categoryOf, type Settings } from "./settings-data";

/** A place, as its note says. */
export interface Place extends LatLng {
  path: string;
  name: string;
  status: string;
  category: string;
  favourite: boolean;
  scores: Record<string, number>;
  weights: Record<string, number>;
  /** The weighted total, or the property "score" if no row is filled in. */
  score: number | null;
  /** Days, the newest first. */
  visited: string[];
  address: string;
  city: string;
  country: string;
  website: string;
  phone: string;
  hours: string;
  cuisine: string;
  wheelchair: string;
  tags: string[];
  image: string;
  wikipedia: string;
  osm?: OsmId;
  /** When the note was made. */
  added: number;
  /** Everything to search in, without accents. */
  text: string;
}

/** What is known about a place that isn't a note yet. */
export interface Draft extends LatLng {
  name: string;
  status?: string;
  category?: string;
  favourite?: boolean;
  visited?: string[];
  address?: string;
  city?: string;
  country?: string;
  website?: string;
  phone?: string;
  hours?: string;
  cuisine?: string;
  wheelchair?: string;
  tags?: string[];
  image?: string;
  wikipedia?: string;
  description?: string;
  osm?: OsmId;
}

export type Properties = Record<string, unknown>;

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : Array.isArray(value) ? value.map(text).filter(Boolean).join(", ") : "";
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(text) : text(value).split(",")).map((v) => v.trim()).filter(Boolean);

/** Letters without accents, so that "karakoy" finds "Karaköy". */
export const fold = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export function readDates(value: unknown): string[] {
  const days = (Array.isArray(value) ? value : [value]).flatMap((v) => (v instanceof Date ? [v.toISOString()] : text(v).split(",")));
  const found = days.map((d) => d.trim().match(/^\d{4}(-\d{2}(-\d{2})?)?/)?.[0] ?? "").filter(Boolean);
  return [...new Set(found)].sort().reverse();
}

export function readPlace(path: string, properties: Properties | undefined, added: number, settings: Pick<Settings, "categories">): Place | null {
  const at = properties && readCoordinates(properties.coordinates);
  if (!at) return null;
  const p = properties;
  const basename = path.replace(/^.*\//, "").replace(/\.md$/, "");
  const category = text(p.category);
  const scores = readScores(p);
  const weights = readWeights(p[WEIGHTS]);
  const place: Place = {
    ...at,
    path,
    name: text(p.name) || basename,
    status: text(p.status),
    category,
    favourite: p.favourite === true || p.favourite === "true",
    scores,
    weights,
    score: total(scoreRows(categoryOf(settings, category)?.criteria ?? [], scores, weights)) ?? (Object.keys(scores).length ? null : readScore(p.score)),
    visited: readDates(p.visited),
    address: text(p.address),
    city: text(p.city),
    country: text(p.country),
    website: text(p.website),
    phone: text(p.phone),
    hours: text(p["opening hours"]),
    cuisine: text(p.cuisine),
    wheelchair: text(p.wheelchair),
    tags: list(p.tags).map((t) => t.replace(/^#/, "")),
    image: text(p.image),
    wikipedia: text(p.wikipedia),
    osm: readOsmId(p.source),
    added,
    text: "",
  };
  place.text = fold([place.name, basename, place.category, place.status, place.address, place.city, place.country, place.cuisine, ...place.tags].join(" "));
  return place;
}

/** The properties for a draft. Empty ones are left out, apart from those that everyone will want to fill in. */
export function toProperties(d: Draft): Properties {
  const out: Properties = {
    coordinates: format(d),
    status: d.status ?? "",
    category: d.category ?? "",
    favourite: d.favourite ? true : undefined,
    visited: d.visited?.length ? d.visited : undefined,
    address: d.address,
    city: d.city,
    country: d.country,
    website: d.website,
    phone: d.phone,
    "opening hours": d.hours,
    cuisine: d.cuisine,
    wheelchair: d.wheelchair,
    tags: d.tags?.length ? d.tags : undefined,
    image: d.image,
    wikipedia: d.wikipedia,
    source: d.osm && osmLink(d.osm),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === "") delete out[k];
  return out;
}

/** Fills in what is missing and says how many properties that were. Nothing that is there changes. */
export function fillMissing(properties: Properties, d: Draft): number {
  let count = 0;
  for (const [k, value] of Object.entries(toProperties(d))) {
    if (["coordinates", "status", "category", "favourite", "visited", "tags"].includes(k)) continue;
    if (text(properties[k])) continue;
    properties[k] = value;
    count++;
  }
  return count;
}

/** A file name that every system accepts. */
export const fileName = (name: string): string =>
  name
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 100)
    .trim() || "Place";

export function fillTemplate(template: string, d: Draft, today: string): string {
  const values: Record<string, string> = {
    name: d.name,
    description: d.description ? `> ${d.description.replace(/\s*\n\s*/g, " ")}${d.wikipedia ? `\n> — [Wikipedia](${d.wikipedia}), CC BY-SA` : ""}` : "",
    address: d.address ?? "",
    city: d.city ?? "",
    country: d.country ?? "",
    date: today,
  };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, key: string) => values[key] ?? all).replace(/\n{3,}/g, "\n\n");
}

export interface Filter {
  lists: string[];
  favourites: boolean;
  category: string;
  score: number;
  text: string;
}

export const NO_FILTER = (): Filter => ({ lists: [], favourites: false, category: "", score: 0, text: "" });
export const isFiltered = (f: Filter): boolean => !!(f.lists.length || f.favourites || f.category || f.score || f.text.trim());

/** Every word has to be somewhere in the place. */
export const matches = (place: Place, words: string): boolean =>
  fold(words)
    .split(/\s+/)
    .every((w) => place.text.includes(w));

export const passes = (p: Place, f: Filter): boolean =>
  (!f.lists.length || f.lists.some((l) => l.toLowerCase() === p.status.toLowerCase())) &&
  (!f.favourites || p.favourite) &&
  (!f.category || f.category.toLowerCase() === p.category.toLowerCase()) &&
  (!f.score || (p.score ?? -1) >= f.score) &&
  (!f.text.trim() || matches(p, f.text));

export type Sort = "score" | "date" | "added" | "name" | "distance";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortPlaces(places: Place[], sort: Sort, far: (p: Place) => number): Place[] {
  const byName = (a: Place, b: Place) => collator.compare(a.name, b.name);
  const by: Record<Sort, (a: Place, b: Place) => number> = {
    score: (a, b) => (b.score ?? -1) - (a.score ?? -1) || byName(a, b),
    date: (a, b) => (b.visited[0] ?? "").localeCompare(a.visited[0] ?? "") || byName(a, b),
    added: (a, b) => b.added - a.added || byName(a, b),
    name: byName,
    distance: () => 0,
  };
  if (sort !== "distance") return [...places].sort(by[sort]);
  return places
    .map((p) => [far(p), p] as const)
    .sort((a, b) => a[0] - b[0])
    .map(([, p]) => p);
}
