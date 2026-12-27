import { type Area, exactness, readArea } from "../area";
import type { LatLng } from "../geo";
import type { OsmId } from "../links";
import { type Found, fromTags, kindOf, street, type Tags } from "./found";
import { getJson, server } from "./http";

const PUBLIC = "https://nominatim.openstreetmap.org";

export interface NominatimPlace {
  osm_type?: string;
  osm_id?: number;
  lat: string;
  lon: string;
  category?: string;
  type?: string;
  name?: string;
  display_name?: string;
  /** South, north, west, east */
  boundingbox?: string[];
  geojson?: { type?: string; coordinates?: unknown };
  address?: Tags;
  extratags?: Tags | null;
  error?: unknown;
}

export function readNominatim(p: NominatimPlace): Found {
  const a = p.address ?? {};
  const country = a.country_code ?? "";
  const road = street(a.road ?? a.pedestrian ?? a.footway ?? a.square, a.house_number, country);
  const town = a.city ?? a.town ?? a.village ?? a.municipality ?? a.hamlet;
  // In Turkey the province is what people call the city, and the town is a part of it.
  const city = (country === "tr" ? (a.province ?? town) : (town ?? a.county ?? a.state)) ?? "";
  const name = p.name || road || p.display_name?.split(",")[0] || "";
  const part = a.neighbourhood ?? a.quarter ?? a.suburb;
  const tags = p.extratags ?? {};
  return {
    name,
    lat: Number(p.lat),
    lng: Number(p.lon),
    kind: kindOf(tags, p.category, p.type, name),
    address: [...new Set([road, part, country === "tr" && town !== city ? town : "", a.postcode])].filter((v) => v && v !== name).join(", "),
    city,
    country: a.country ?? "",
    size: p.boundingbox ? Math.abs(Number(p.boundingbox[3]) - Number(p.boundingbox[2])) : undefined,
    osm: p.osm_id && /^(node|way|relation)$/.test(p.osm_type ?? "") ? { type: p.osm_type as OsmId["type"], id: p.osm_id } : undefined,
    ...fromTags(tags),
    complete: true,
  };
}

const ALL = { format: "jsonv2", addressdetails: "1", extratags: "1" };

const ask = <T>(url: string, path: string, params: Record<string, string>, language: string) =>
  getJson<T>(`${server(url, PUBLIC)}/${path}?${new URLSearchParams({ ...params, ...ALL })}`, { language, slow: true });

/** Only when someone asks for it: the public server doesn't allow searching while typing. */
export async function searchNominatim(url: string, query: string, near: (LatLng & { zoom: number }) | null, language: string): Promise<Found[]> {
  const params: Record<string, string> = { q: query, limit: "8" };
  if (near && near.zoom > 6) {
    const reach = 360 / 2 ** near.zoom;
    params.viewbox = [near.lng - reach, near.lat - reach, near.lng + reach, near.lat + reach].map((v) => v.toFixed(2)).join(",");
  }
  return (await ask<NominatimPlace[]>(url, "search", params, language)).map(readNominatim).filter((f) => f.name);
}

export async function lookUpNominatim(url: string, osm: OsmId, language: string): Promise<Found | null> {
  const [found] = await ask<NominatimPlace[]>(url, "lookup", { osm_ids: `${osm.type[0].toUpperCase()}${osm.id}` }, language);
  return found ? readNominatim(found) : null;
}

/** The boundary of a city or district. */
export async function boundaryNominatim(url: string, osm: OsmId, name: string, size: number | undefined, language: string): Promise<Area | null> {
  const polygon = { polygon_geojson: "1", polygon_threshold: String(exactness(size)) };
  // A city can be a single point on the map. Then there is often a boundary with the same name.
  const [found] =
    osm.type === "node"
      ? (await ask<NominatimPlace[]>(url, "search", { q: name, limit: "5", ...polygon }, language)).filter((p) => /Polygon$/.test(p.geojson?.type ?? ""))
      : await ask<NominatimPlace[]>(url, "lookup", { osm_ids: `${osm.type[0].toUpperCase()}${osm.id}`, ...polygon }, language);
  return found ? readArea(osm, name, found.geojson) : null;
}

/** What is at this spot. */
export async function reverseNominatim(url: string, at: LatLng, language: string): Promise<Found | null> {
  const found = await ask<NominatimPlace>(url, "reverse", { lat: at.lat.toFixed(6), lon: at.lng.toFixed(6), zoom: "18" }, language);
  return found.error || !found.lat ? null : readNominatim(found);
}
