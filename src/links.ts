import { type LatLng, parseCoordinates, round, valid } from "./geo";

export interface OsmId {
  type: "node" | "way" | "relation";
  id: number;
}

/** What a pasted link says about a place. */
export interface Linked {
  at: LatLng | null;
  name: string;
  osm?: OsmId;
}

const NUMBER = "(-?\\d{1,3}(?:\\.\\d+)?)";
const PAIR = new RegExp(`^\\s*${NUMBER}\\s*,\\s*${NUMBER}\\s*$`);

const at = (lat?: string | null, lng?: string | null): LatLng | null => {
  if (!lat || !lng) return null;
  const [a, b] = [Number(lat), Number(lng)];
  return valid(a, b) ? { lat: round(a), lng: round(b) } : null;
};
const pair = (text: string | null): LatLng | null => {
  const m = text?.match(PAIR);
  return m ? at(m[1], m[2]) : null;
};
const decode = (text: string): string => {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
};

export const osmLink = ({ type, id }: OsmId): string => `https://www.openstreetmap.org/${type}/${id}`;

export function readOsmId(text: unknown): OsmId | undefined {
  const m = typeof text === "string" ? text.match(/\b(node|way|relation)[/:=\s]+(\d+)/) : null;
  return m ? { type: m[1] as OsmId["type"], id: Number(m[2]) } : undefined;
}

/** Links that only say where to go next, so they have to be asked. */
export const isShortLink = (text: string): boolean => /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\/\S+$/i.test(text.trim());

/** Finds the place in a Google Maps, OpenStreetMap, Apple Maps, Bing, Waze or geo: link, without asking anyone. */
export function parseLink(text: string): Linked | null {
  const s = text.trim();
  const geo = s.match(/^geo:(-?[\d.]+),(-?[\d.]+)(?:[^?]*)(?:\?(.*))?$/i);
  if (geo) {
    // Phones write geo:0,0?q=41.02,28.97(Name)
    const q = decode(new URLSearchParams(geo[3] ?? "").get("q") ?? "");
    const named = q.match(/^(-?[\d.]+),(-?[\d.]+)(?:\((.*)\))?$/);
    if (named) return { at: at(named[1], named[2]), name: named[3] ?? "" };
    const point = at(geo[1], geo[2]);
    return point && (point.lat || point.lng) ? { at: point, name: "" } : q ? { at: null, name: q } : null;
  }
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.replace(/^www\./, "");
  const q = url.searchParams;

  if (/(^|\.)google\.[a-z.]+$/.test(host)) return google(url);
  if (host === "openstreetmap.org" || host === "osm.org") {
    const osm = readOsmId(url.pathname);
    const view = url.hash.match(/map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/);
    const point = at(q.get("mlat"), q.get("mlon")) ?? at(view?.[1], view?.[2]);
    return point || osm ? { at: point, name: q.get("query") ?? "", osm } : null;
  }
  if (host === "maps.apple.com") {
    const point = pair(q.get("coordinate")) ?? pair(q.get("ll")) ?? pair(q.get("q")) ?? pair(q.get("sll"));
    const name = q.get("name") ?? (pair(q.get("q")) ? "" : q.get("q")) ?? "";
    return point || name ? { at: point, name } : null;
  }
  if (host.endsWith("bing.com")) {
    const cp = q.get("cp")?.split("~");
    return cp ? { at: at(cp[0], cp[1]), name: "" } : null;
  }
  if (host.endsWith("waze.com")) {
    const point = pair(q.get("ll")) ?? pair(q.get("latlng"));
    return point ? { at: point, name: "" } : null;
  }
  return null;
}

function google(url: URL): Linked | null {
  if (url.hostname.startsWith("consent.") && url.searchParams.get("continue")) return parseLink(url.searchParams.get("continue")!);
  if (!/^\/maps/.test(url.pathname) && !url.hostname.startsWith("maps.")) return null;
  const path = url.pathname;
  const q = url.searchParams.get("q") ?? url.searchParams.get("query") ?? "";
  const segment = path.match(/\/(?:place|search)\/([^/@]+)/)?.[1];
  let name = segment ? decode(segment) : "";
  // The pin of the place itself comes first; @ is only the middle of the view.
  const pin = path.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/);
  const view = path.match(/\/@(-?[\d.]+),(-?[\d.]+)/);
  const point = at(pin?.[1], pin?.[2]) ?? parseCoordinates(name) ?? pair(q) ?? at(view?.[1], view?.[2]) ?? pair(url.searchParams.get("ll")) ?? pair(url.searchParams.get("center"));
  if (parseCoordinates(name)) name = "";
  if (!name && !pair(q)) name = q;
  return point || name ? { at: point, name } : null;
}

/** Finds the place on the page that a short Google link leads to. */
export function parsePage(html: string): Linked | null {
  const text = html.replace(/\\u003d/g, "=").replace(/\\u0026|&amp;/g, "&").replace(/\\\//g, "/");
  let best: Linked | null = null;
  for (const m of text.matchAll(/https?:\/\/(?:www\.|maps\.|consent\.)?google\.[a-z.]+\/(?:maps|m\?|ml\?)[^\s"'<>\\]+/g)) {
    const found = parseLink(m[0]) ?? parseLink(decode(m[0]));
    if (found?.at && found.name) return found;
    best = found?.at ? found : best ?? found;
  }
  return best;
}

/** Coordinates or a link that says by itself where it is. */
export function directLink(text: string): Linked | null {
  const at = parseCoordinates(text);
  return at ? { at, name: "" } : parseLink(text);
}
