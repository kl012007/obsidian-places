import type { LatLng } from "../geo";
import { type Found, kindOf, street } from "./found";
import { type Ask, getJson, server } from "./http";

const PUBLIC = "https://photon.komoot.io";
/** The languages that Photon has names in. Others get the local name. */
const LANGUAGES = ["en", "de", "fr"];

export interface PhotonAnswer {
  features?: { geometry: { coordinates: [number, number] }; properties: Record<string, string | number | undefined> & { extent?: number[] } }[];
}

export function readPhoton(answer: PhotonAnswer): Found[] {
  const seen = new Set<string>();
  return (answer.features ?? []).flatMap(({ geometry, properties: p }): Found[] => {
    const s = (k: string) => (p[k] === undefined ? "" : String(p[k]));
    const road = street(s("street"), s("housenumber"), s("countrycode"));
    const name = s("name") || road;
    const type = ({ N: "node", W: "way", R: "relation" } as const)[s("osm_type") as "N"];
    if (!name || seen.has(s("osm_type") + s("osm_id"))) return [];
    seen.add(s("osm_type") + s("osm_id"));
    const [lng, lat] = geometry.coordinates;
    const turkish = s("countrycode") === "TR";
    const isCity = ["city", "town", "village"].includes(s("osm_value"));
    return [
      {
        name,
        lat,
        lng,
        kind: kindOf({}, s("osm_key"), s("osm_value"), name),
        address: [...new Set([road, s("district") || s("locality"), turkish ? s("city") : ""])].filter((v) => v && v !== name).join(", "),
        city: turkish ? s("state") || s("city") : s("city") || (isCity ? name : "") || s("county") || s("state"),
        country: s("country"),
        size: Array.isArray(p.extent) ? Math.abs(p.extent[2] - p.extent[0]) : undefined,
        osm: type && p.osm_id ? { type, id: Number(p.osm_id) } : undefined,
      },
    ];
  });
}

/** Search while typing. */
export async function searchPhoton(url: string, query: string, near: (LatLng & { zoom: number }) | null, language: string, ask: Ask = {}): Promise<Found[]> {
  const q = new URLSearchParams({ q: query, limit: "8", lang: LANGUAGES.includes(language) ? language : "default" });
  if (near) {
    q.set("lat", near.lat.toFixed(2));
    q.set("lon", near.lng.toFixed(2));
    q.set("zoom", String(Math.round(near.zoom)));
  }
  return readPhoton(await getJson<PhotonAnswer>(`${server(url, PUBLIC)}/api?${q}`, { timeout: 8_000, ...ask }));
}
