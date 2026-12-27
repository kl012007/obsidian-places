import { distance, type LatLng } from "../geo";
import type { OsmId } from "../links";
import { type Found, fromTags, kindOf, street, type Tags } from "./found";
import { getJson, server } from "./http";

const PUBLIC = "https://overpass-api.de";

interface Element {
  type: OsmId["type"];
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Tags;
}
export interface OverpassAnswer {
  elements?: Element[];
}

export function readOverpass(answer: OverpassAnswer, language: string): Found[] {
  return (answer.elements ?? []).flatMap((e): Found[] => {
    const t = e.tags ?? {};
    const at = e.center ?? e;
    const name = t[`name:${language}`] ?? t.name ?? "";
    if (at.lat === undefined || at.lon === undefined) return [];
    return [
      {
        name,
        lat: at.lat,
        lng: at.lon,
        kind: kindOf(t, "", "", name),
        address: [street(t["addr:street"], t["addr:housenumber"], t["addr:country"]), t["addr:postcode"]].filter(Boolean).join(", "),
        city: t["addr:city"] ?? "",
        country: "",
        osm: { type: e.type, id: e.id },
        ...fromTags(t),
        complete: true,
      },
    ];
  });
}

const ask = (url: string, query: string) =>
  getJson<OverpassAnswer>(`${server(url, PUBLIC)}/api/interpreter`, { body: `data=${encodeURIComponent(`[out:json][timeout:15];${query}`)}`, timeout: 18_000 });

export async function lookUpOverpass(url: string, osm: OsmId, language: string): Promise<Found | null> {
  return readOverpass(await ask(url, `${osm.type}(${osm.id});out tags center;`), language)[0] ?? null;
}

/** Shops and sights with a name around a spot, the nearest first. */
export async function nearbyOverpass(url: string, at: LatLng, metres: number, language: string): Promise<Found[]> {
  const around = `(around:${metres},${at.lat.toFixed(6)},${at.lng.toFixed(6)})`;
  const query = `(${["amenity", "shop", "tourism", "historic", "leisure"].map((k) => `nwr${around}[name][${k}];`).join("")});out tags center 20;`;
  return readOverpass(await ask(url, query), language)
    .filter((f) => f.name)
    .sort((a, b) => distance(a, at) - distance(b, at));
}
