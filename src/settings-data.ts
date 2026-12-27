import type { Area } from "./area";
import type { Criterion } from "./score";

export interface PlaceList {
  /** Also what stands in the notes, as "status". */
  name: string;
  color: string;
  /** For places where you have been. */
  visited: boolean;
}

export interface Category {
  /** Only for the original ones, so that map data still finds them under a new name. */
  id: string;
  /** Also what stands in the notes, as "category". */
  name: string;
  icon: string;
  criteria: Criterion[];
}

export type BaseMap = "streets" | "osm" | "outline" | "custom";

export interface Settings {
  folder: string;
  template: string;
  lists: PlaceList[];
  categories: Category[];
  baseMap: BaseMap;
  customUrl: string;
  customAttribution: string;
  globe: boolean;
  labels: boolean;
  search: "photon" | "nominatim" | "off";
  photonUrl: string;
  nominatimUrl: string;
  details: "nominatim" | "overpass" | "off";
  overpassUrl: string;
  wikipedia: boolean;
  language: string;
  /** Boundaries that were looked up, so that they are there without a connection. */
  areas: Area[];
  /** The table was made once. It isn't made again if someone deletes it. */
  baseMade: boolean;
}

const rows = (text: string): Criterion[] => text.split(", ").map((r) => ({ name: r.replace(/ [\d.]+$/, ""), weight: Number(r.match(/[\d.]+$/)![0]) }));

export const defaultCategories = (): Category[] => [
  { id: "restaurant", name: "Restaurant", icon: "utensils", criteria: rows("Food 3, Service 2, Atmosphere 1, Price 1") },
  { id: "cafe", name: "Café", icon: "coffee", criteria: rows("Coffee 3, Food 2, Atmosphere 2, Service 1, Price 1") },
  { id: "bar", name: "Bar", icon: "martini", criteria: rows("Drinks 3, Atmosphere 3, Service 1, Price 1") },
  { id: "shop", name: "Shop", icon: "shopping-bag", criteria: rows("Selection 3, Quality 2, Service 1, Price 2") },
  { id: "hotel", name: "Hotel", icon: "bed-double", criteria: rows("Room 3, Cleanliness 2, Location 2, Service 1, Price 2") },
  { id: "museum", name: "Museum", icon: "landmark", criteria: rows("Collection 3, Presentation 2, Building 1, Price 1") },
  { id: "sight", name: "Sight", icon: "camera", criteria: rows("Beauty 3, Worth the trip 2, Crowds 1, Price 1") },
  { id: "nature", name: "Nature", icon: "trees", criteria: rows("Scenery 3, Quiet 2, Getting there 1") },
  { id: "activity", name: "Activity", icon: "ticket", criteria: rows("Fun 3, Organisation 1, Price 1") },
  { id: "city", name: "City", icon: "building-2", criteria: rows("Things to do 3, Food 2, Atmosphere 2, Getting around 1, Price 1") },
  { id: "other", name: "Other", icon: "map-pin", criteria: rows("Overall 1") },
];

export const DEFAULTS = (): Settings => ({
  folder: "Places",
  // The empty line is for the cursor. Obsidian puts it into the first line, and shows a block as code while the cursor is in it.
  template: "\n```place\n```\n\n{{description}}\n\n## Notes\n\n",
  lists: [
    { name: "Been", color: "#1f9d6b", visited: true },
    { name: "Want to go", color: "#3b76e1", visited: false },
  ],
  categories: defaultCategories(),
  baseMap: "streets",
  customUrl: "",
  customAttribution: "",
  globe: true,
  labels: true,
  search: "photon",
  photonUrl: "",
  nominatimUrl: "",
  details: "nominatim",
  overpassUrl: "",
  wikipedia: true,
  language: "",
  areas: [],
  baseMade: false,
});

/** Colours for new lists. */
export const COLORS = ["#d9822b", "#9b59b6", "#d6456b", "#16908f", "#8a6d3b", "#5b6fd6", "#6b7785"];
/** The colour of a place whose status is on no list. */
export const NO_LIST = "#7d8590";

/** Loaded settings may be older, or edited by hand. */
export function readSettings(data: unknown): Settings {
  const saved = (data && typeof data === "object" ? data : {}) as Partial<Settings>;
  const s = { ...DEFAULTS(), ...saved };
  s.lists = Array.isArray(saved.lists) && saved.lists.length ? saved.lists : DEFAULTS().lists;
  s.categories = Array.isArray(saved.categories) && saved.categories.length ? saved.categories : defaultCategories();
  if (!Array.isArray(s.areas)) s.areas = [];
  return s;
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
export const listOf = (s: Pick<Settings, "lists">, name: string): PlaceList | undefined => s.lists.find((l) => same(l.name, name));
export const categoryOf = (s: Pick<Settings, "categories">, name: string): Category | undefined => s.categories.find((c) => same(c.name, name));
/** The category for something from the map, by the id of an original one. */
export const categoryById = (s: Pick<Settings, "categories">, id: string): Category =>
  s.categories.find((c) => c.id === id) ?? s.categories.find((c) => c.id === "other") ?? s.categories[s.categories.length - 1];
