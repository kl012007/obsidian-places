export interface LatLng {
  lat: number;
  lng: number;
}

export const valid = (lat: number, lng: number): boolean => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** Six decimals are about ten centimetres. */
export const round = (value: number): number => Math.round(value * 1e6) / 1e6;

export const format = ({ lat, lng }: LatLng): string => `${round(lat)}, ${round(lng)}`;

const DEGREES = /(-?\d{1,3}(?:[.,]\d+)?)\s*°?\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|''|′′)\s*)?/.source;
const WITH_LETTERS = new RegExp(`^${DEGREES}([NS])[\\s,;]*${DEGREES}([EWO])$`, "i");
const LETTERS_FIRST = new RegExp(`^([NS])\\s*${DEGREES}[\\s,;]*([EWO])\\s*${DEGREES}$`, "i");

const degrees = (d: string, m?: string, s?: string): number =>
  [d, m, s].reduce((sum, part, i) => sum + (part ? parseFloat(part.replace(",", ".")) / 60 ** i : 0), 0);

/** Reads coordinates that a person typed or copied: 41.0256, 28.9741 or 41°1'32.2"N 28°58'26.8"E. */
export function parseCoordinates(text: string): LatLng | null {
  const s = text.trim().replace(/^[([]|[)\]]$/g, "").trim();
  let lat: number, lng: number;
  let m = s.match(/^([-+−]?\d{1,3}(?:\.\d+)?)°?\s*[,;\s]\s*([-+−]?\d{1,3}(?:\.\d+)?)°?$/) ?? s.match(/^([-+−]?\d{1,3},\d+)\s*[;\s]\s*([-+−]?\d{1,3},\d+)$/);
  if (m) {
    [lat, lng] = [m[1], m[2]].map((v) => parseFloat(v.replace("−", "-").replace(",", ".")));
  } else if ((m = s.match(WITH_LETTERS))) {
    lat = degrees(m[1], m[2], m[3]) * (/s/i.test(m[4]) ? -1 : 1);
    lng = degrees(m[5], m[6], m[7]) * (/w/i.test(m[8]) ? -1 : 1);
  } else if ((m = s.match(LETTERS_FIRST))) {
    lat = degrees(m[2], m[3], m[4]) * (/s/i.test(m[1]) ? -1 : 1);
    lng = degrees(m[6], m[7], m[8]) * (/w/i.test(m[5]) ? -1 : 1);
  } else return null;
  return valid(lat, lng) ? { lat: round(lat), lng: round(lng) } : null;
}

/** Coordinates from a property: text, a list of two, or an object. */
export function readCoordinates(value: unknown): LatLng | null {
  if (typeof value === "string") return parseCoordinates(value);
  if (Array.isArray(value)) {
    if (value.length === 1) return readCoordinates(value[0]);
    if (value.length !== 2) return null;
    const [lat, lng] = value.map((v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN));
    return valid(lat, lng) ? { lat, lng } : null;
  }
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    return readCoordinates([v.lat ?? v.latitude, v.lng ?? v.lon ?? v.longitude]);
  }
  return null;
}

/** Metres between two points. */
export function distance(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const formatDistance = (metres: number): string =>
  metres < 950 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : metres < 9_950 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres / 1000).toLocaleString("en")} km`;
