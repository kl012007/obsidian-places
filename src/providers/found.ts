import type { LatLng } from "../geo";
import type { OsmId } from "../links";
import { fold } from "../place";
import { categoryOfTag } from "../poi";

/** A place that a search or the map found. */
export interface Found extends LatLng {
  name: string;
  /** The id of one of the original categories. */
  kind: string;
  address: string;
  city: string;
  country: string;
  osm?: OsmId;
  website?: string;
  phone?: string;
  hours?: string;
  cuisine?: string;
  wheelchair?: string;
  wikidata?: string;
  wikipedia?: string;
  /** How wide it is, in degrees. */
  size?: number;
  /** Everything that OpenStreetMap knows is in here, so there is no need to ask again. */
  complete?: boolean;
}

export type Tags = Record<string, string | undefined>;

const words = (value?: string): string | undefined => value?.split(";").map((v) => v.trim().replace(/_/g, " ")).filter(Boolean).join(", ") || undefined;
const link = (value?: string): string | undefined => {
  const first = value?.split(";")[0].trim();
  return first ? (/^https?:\/\//i.test(first) ? first : `https://${first}`) : undefined;
};

/** The details that OpenStreetMap tags hold. */
export const fromTags = (t: Tags): Pick<Found, "website" | "phone" | "hours" | "cuisine" | "wheelchair" | "wikidata" | "wikipedia"> => ({
  website: link(t.website ?? t["contact:website"] ?? t.url),
  phone: (t.phone ?? t["contact:phone"] ?? t["contact:mobile"])?.split(";")[0].trim(),
  hours: t.opening_hours,
  cuisine: words(t.cuisine),
  wheelchair: t.wheelchair,
  wikidata: t.wikidata?.split(";")[0].trim(),
  wikipedia: t.wikipedia,
});

const KEYS = ["amenity", "tourism", "shop", "historic", "leisure", "natural", "craft", "place", "sport"];

const PALACE = /(^| )(palace|castle|sarayi|kalesi|hisari|schloss)$|^(schloss|chateau|palais|palazzo|palacio|castello|castillo) /;

/** Something can be a museum and a tower at once, so the first of these keys that says something counts. */
export function kindOf(tags: Tags, key = "", value = "", name = ""): string {
  const found = [...(value ? [categoryOfTag(key, value)] : []), ...KEYS.filter((k) => tags[k]).map((k) => categoryOfTag(k, tags[k]!))];
  const kind = found.find((k) => k !== "other") ?? "other";
  // The grounds of a palace are a park in OpenStreetMap, and are often what a search finds.
  return (kind === "nature" || kind === "other") && PALACE.test(fold(name)) ? "sight" : kind;
}

/** A street with a number after it, or before it where that is the custom. */
export const street = (road = "", number = "", country = ""): string =>
  !road ? "" : !number ? road : /^(us|gb|ie|ca|au|nz|fr|in|il|za|sg|my|ph|lu)$/i.test(country) ? `${number} ${road}` : `${road} ${number}`;
