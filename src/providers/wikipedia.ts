import { distance, type LatLng } from "../geo";
import { fold } from "../place";
import { getJson, HttpError } from "./http";

export interface Article {
  title: string;
  description: string;
  image: string;
  link: string;
}

export interface Summary {
  type?: string;
  title?: string;
  extract?: string;
  thumbnail?: { source: string };
  content_urls?: { desktop?: { page?: string } };
}

/** The first two sentences or so. Abbreviations such as "St. Paul" don't end one. */
export function shorten(text: string, limit = 320): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const end = Math.max(...[...cut.matchAll(/[^\s.]{3,}[.!?](?=\s+\p{Lu})/gu)].map((m) => m.index + m[0].length), -1);
  return end > 60 ? cut.slice(0, end) : `${cut.replace(/\s+\S*$/, "")}…`;
}

export function readSummary(s: Summary): Article | null {
  if (!s.title || !s.extract || s.type === "disambiguation") return null;
  return {
    title: s.title,
    description: shorten(s.extract.trim()),
    image: s.thumbnail?.source.replace(/\?.*$/, "") ?? "",
    link: s.content_urls?.desktop?.page ?? "",
  };
}

const ok = (language: string): boolean => /^[a-z]{2,3}(-[a-z-]+)?$/.test(language);

async function summary(language: string, title: string): Promise<Article | null> {
  if (!ok(language)) return null;
  try {
    return readSummary(await getJson<Summary>(`https://${language}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`));
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
}

export interface Entities {
  entities?: Record<string, { sitelinks?: Record<string, { title: string }> }>;
}

/** The article about a place that OpenStreetMap links to, in one of these languages. */
export async function articleOf(wikidata: string | undefined, wikipedia: string | undefined, languages: string[]): Promise<Article | null> {
  const tagged = wikipedia?.match(/^([a-z-]+):(.+)$/);
  if (tagged && tagged[1] === languages[0]) return summary(tagged[1], tagged[2]);
  if (wikidata && /^Q\d+$/.test(wikidata)) {
    const sites = languages.filter(ok).map((l) => `${l}wiki`);
    const answer = await getJson<Entities>(
      `https://www.wikidata.org/w/api.php?${new URLSearchParams({ action: "wbgetentities", ids: wikidata, props: "sitelinks", sitefilter: sites.join("|"), format: "json" })}`
    ).catch(() => null);
    const links = answer?.entities?.[wikidata]?.sitelinks ?? {};
    for (const l of languages) if (links[`${l}wiki`]) return summary(l, links[`${l}wiki`].title);
  }
  return tagged ? summary(tagged[1], tagged[2]) : null;
}

export interface GeoSearch {
  query?: { geosearch?: { title: string; lat: number; lon: number }[] };
}

/** How many words two names differ by, if one is the other plus more. A place and its article often differ by one, such as "museum". */
export function apart(a: string, b: string): number {
  const [x, y] = [a, b].map((s) => new Set(fold(s).replace(/\(.*?\)/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1)));
  const [small, large] = x.size < y.size ? [x, y] : [y, x];
  return small.size > 0 && [...small].every((w) => large.has(w)) ? large.size - small.size : Infinity;
}

/** An article about something with this name at this spot. */
export async function articleNear(name: string, at: LatLng, languages: string[]): Promise<Article | null> {
  for (const l of languages.filter(ok)) {
    const q = new URLSearchParams({ action: "query", list: "geosearch", gscoord: `${at.lat.toFixed(5)}|${at.lng.toFixed(5)}`, gsradius: "500", gslimit: "20", format: "json" });
    const answer = await getJson<GeoSearch>(`https://${l}.wikipedia.org/w/api.php?${q}`);
    const found = (answer.query?.geosearch ?? [])
      .map((a) => ({ title: a.title, apart: apart(a.title, name), far: distance(at, { lat: a.lat, lng: a.lon }) }))
      .filter((a) => a.apart <= 1)
      // The same name first: right next to a synagogue is the article about the attack on it.
      .sort((a, b) => a.apart - b.apart || a.far - b.far)[0];
    if (found) return summary(l, found.title);
  }
  return null;
}
