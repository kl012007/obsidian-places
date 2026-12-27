import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import { POI_CLASSES } from "./poi";

/** The colours of the background map, made to sit quietly behind the dots in both themes. */
export interface Palette {
  land: string; water: string; green: string; wood: string; sand: string; ice: string; built: string; building: string;
  road: string; casing: string; main: string; motorway: string; rail: string; border: string;
  text: string; halo: string; quiet: string; waterText: string; poi: string;
}

export const LIGHT: Palette = {
  land: "#f5f3ee", water: "#b5d6e6", green: "#dcebd0", wood: "#cfe3c4", sand: "#f3e9cd", ice: "#ffffff", built: "#efece6", building: "#e5e0d7",
  road: "#ffffff", casing: "#ddd8ce", main: "#fdf0cd", motorway: "#f8d996", rail: "#cfcac2", border: "#b3a7bd",
  text: "#3f434c", halo: "#ffffff", quiet: "#767b86", waterText: "#4f7f99", poi: "#6f6a62",
};
export const DARK: Palette = {
  land: "#22252a", water: "#142b38", green: "#23322a", wood: "#22352a", sand: "#37342b", ice: "#3a4148", built: "#272a30", building: "#30343b",
  road: "#3a3f47", casing: "#1c1f23", main: "#4a4d50", motorway: "#66583a", rail: "#40454d", border: "#6d6480",
  text: "#d4d7dd", halo: "#1b1d21", quiet: "#9298a3", waterText: "#6f9cb3", poi: "#a3a39d",
};

const VECTOR = "https://tiles.openfreemap.org/planet";
const RASTER = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const OUTLINE = '<a href="https://www.naturalearthdata.com">Natural Earth</a>';

/** Fonts of the device, so there is nothing to download for names either. */
const FONT = ["sans-serif"];
// "Bold" is read from the name. After "sans-serif" itself it wouldn't be valid, and the letters would come out tiny.
export const BOLD = ["Sans Bold"];

export interface Look {
  dark: boolean;
  globe: boolean;
  language: string;
  world: FeatureCollection;
  borders: FeatureCollection;
  countries: FeatureCollection;
}

const grow = (...stops: [number, number][]): ExpressionSpecification => ["interpolate", ["exponential", 1.5], ["zoom"], ...stops.flat()] as unknown as ExpressionSpecification;
const step = (...stops: [number, number][]): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], ...stops.flat()] as unknown as ExpressionSpecification;
const is = (...classes: string[]): FilterSpecification => ["in", ["get", "class"], ["literal", classes]] as FilterSpecification;
const all = (...filters: unknown[]): FilterSpecification => ["all", ...filters] as FilterSpecification;

function base(look: Look, p: Palette): StyleSpecification {
  return {
    version: 8,
    projection: { type: look.globe ? "globe" : "mercator" },
    sky: { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.7, 5, 0.3, 7, 0] },
    sources: {
      world: { type: "geojson", data: look.world, attribution: OUTLINE },
      borders: { type: "geojson", data: look.borders },
      countries: { type: "geojson", data: look.countries },
    },
    layers: [],
  };
}

const background = (color: string): LayerSpecification => ({ id: "background", type: "background", paint: { "background-color": color } });

/** The built-in outline. It lies under the other maps and shows whenever they can't be loaded. */
const outline = (p: Palette, visible: boolean): LayerSpecification[] => {
  const layout = { visibility: visible ? "visible" : "none" } as const;
  return [
    { id: "world-land", type: "fill", source: "world", layout, paint: { "fill-color": p.land, "fill-antialias": true } },
    { id: "world-borders", type: "line", source: "borders", layout, paint: { "line-color": p.border, "line-width": step([0, 0.5], [6, 1.2]) } },
  ];
};
const outlineNames = (p: Palette, visible: boolean): LayerSpecification => ({
  id: "world-names",
  type: "symbol",
  source: "countries",
  filter: ["<=", ["get", "from"], ["zoom"]],
  layout: {
    visibility: visible ? "visible" : "none",
    "text-field": ["get", "name"],
    "text-font": FONT,
    "text-size": step([1, 10], [5, 14]),
    "text-max-width": 7,
    "text-padding": 6,
  },
  paint: { "text-color": p.quiet, "text-halo-color": p.land, "text-halo-width": 1.2 },
});
export const OUTLINE_LAYERS = ["world-land", "world-borders", "world-names"];

export function outlineStyle(look: Look): StyleSpecification {
  const p = look.dark ? DARK : LIGHT;
  return { ...base(look, p), layers: [background(p.water), ...outline(p, true), outlineNames(p, true)] };
}

/** Tiles that are pictures, such as OpenStreetMap's own. In a dark theme they are turned dark. */
export function rasterStyle(look: Look, url = RASTER, attribution = OSM): StyleSpecification {
  const p = look.dark ? DARK : LIGHT;
  const s = base(look, p);
  s.sources.tiles = { type: "raster", tiles: [url], tileSize: 256, maxzoom: 19, attribution };
  s.layers = [
    background(p.water),
    ...outline(p, true),
    outlineNames(p, false),
    {
      id: "tiles",
      type: "raster",
      source: "tiles",
      paint: look.dark
        ? { "raster-brightness-min": 0.92, "raster-brightness-max": 0.1, "raster-hue-rotate": 180, "raster-saturation": -0.35, "raster-fade-duration": 150 }
        : { "raster-fade-duration": 150 },
    },
  ];
  return s;
}

/** Vector tiles in the OpenMapTiles schema, such as OpenFreeMap's. */
export function streetStyle(look: Look, url = VECTOR, attribution?: string): StyleSpecification {
  const p = look.dark ? DARK : LIGHT;
  const s = base(look, p);
  s.sources.tiles = /\{z\}/.test(url) ? { type: "vector", tiles: [url], maxzoom: 14, attribution } : { type: "vector", url, ...(attribution ? { attribution } : {}) };
  const name: ExpressionSpecification = ["coalesce", ["get", `name:${look.language}`], ["get", "name:latin"], ["get", "name"]] as ExpressionSpecification;
  const from = { source: "tiles" } as const;
  const line = { "line-cap": "round", "line-join": "round" } as const;
  const surface = ["match", ["get", "brunnel"], "tunnel", 0.45, 1] as unknown as ExpressionSpecification;
  const road = (id: string, classes: string[], color: string, width: [number, number][], minzoom: number, casing = true): LayerSpecification[] => [
    ...(casing
      ? [
          {
            id: `${id}-casing`, type: "line", ...from, "source-layer": "transportation", minzoom: Math.max(minzoom, 11), filter: is(...classes), layout: line,
            paint: { "line-color": p.casing, "line-opacity": surface, "line-width": grow(...width.map(([z, w]): [number, number] => [z, w + (z < 13 ? 0.8 : 1.8)])) },
          } as LayerSpecification,
        ]
      : []),
    { id, type: "line", ...from, "source-layer": "transportation", minzoom, filter: is(...classes), layout: line, paint: { "line-color": color, "line-opacity": surface, "line-width": grow(...width) } },
  ];
  const place = (id: string, classes: string[], size: [number, number][], minzoom: number, maxzoom: number, extra: Partial<Record<string, unknown>> = {}): LayerSpecification =>
    ({
      id: `place-${id}`, type: "symbol", ...from, "source-layer": "place", minzoom, maxzoom, filter: is(...classes),
      layout: { "text-field": name, "text-font": FONT, "text-size": step(...size), "text-max-width": 8, "symbol-sort-key": ["coalesce", ["get", "rank"], 99], "text-padding": 4, ...(extra.layout as object) },
      paint: { "text-color": p.text, "text-halo-color": p.halo, "text-halo-width": 1.4, "text-halo-blur": 0.4, ...(extra.paint as object) },
    }) as LayerSpecification;

  s.layers = [
    background(p.land),
    ...outline(p, false),
    { id: "ice", type: "fill", ...from, "source-layer": "landcover", filter: is("ice"), paint: { "fill-color": p.ice, "fill-opacity": 0.7 } },
    { id: "wood", type: "fill", ...from, "source-layer": "landcover", filter: is("wood"), paint: { "fill-color": p.wood, "fill-opacity": step([6, 0.35], [12, 0.8]) } },
    { id: "grass", type: "fill", ...from, "source-layer": "landcover", filter: is("grass"), paint: { "fill-color": p.green, "fill-opacity": 0.8 } },
    { id: "sand", type: "fill", ...from, "source-layer": "landcover", filter: is("sand"), paint: { "fill-color": p.sand, "fill-opacity": 0.7 } },
    { id: "built", type: "fill", ...from, "source-layer": "landuse", filter: is("residential", "suburb", "neighbourhood", "commercial", "retail", "industrial"), paint: { "fill-color": p.built, "fill-opacity": step([8, 0.9], [14, 0.6]) } },
    { id: "park", type: "fill", ...from, "source-layer": "park", paint: { "fill-color": p.green, "fill-opacity": step([5, 0.3], [11, 0.55]) } },
    { id: "cemetery", type: "fill", ...from, "source-layer": "landuse", filter: is("cemetery", "pitch", "track"), paint: { "fill-color": p.green } },
    { id: "waterway", type: "line", ...from, "source-layer": "waterway", layout: line, paint: { "line-color": p.water, "line-width": grow([8, 0.4], [14, 2], [18, 8]) } },
    { id: "water", type: "fill", ...from, "source-layer": "water", filter: ["!=", ["get", "brunnel"], "tunnel"], paint: { "fill-color": p.water } },
    { id: "runway", type: "line", ...from, "source-layer": "aeroway", minzoom: 11, paint: { "line-color": p.casing, "line-width": grow([11, 1], [16, 20]) } },
    { id: "building", type: "fill", ...from, "source-layer": "building", minzoom: 14, paint: { "fill-color": p.building, "fill-opacity": step([14, 0], [15.5, 1]) } },
    { id: "square", type: "fill", ...from, "source-layer": "transportation", minzoom: 13, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": p.road, "fill-opacity": 0.6 } },
    { id: "path", type: "line", ...from, "source-layer": "transportation", minzoom: 14.5, filter: is("path", "track"), layout: line, paint: { "line-color": p.casing, "line-width": grow([14, 0.8], [18, 3]), "line-dasharray": [2, 1.6] } },
    { id: "ferry", type: "line", ...from, "source-layer": "transportation", minzoom: 9, filter: is("ferry"), paint: { "line-color": p.waterText, "line-opacity": 0.28, "line-width": 1, "line-dasharray": [4, 3] } },
    { id: "rail", type: "line", ...from, "source-layer": "transportation", minzoom: 9, filter: all(is("rail", "transit"), ["!=", ["get", "brunnel"], "tunnel"]), paint: { "line-color": p.rail, "line-width": grow([9, 0.6], [16, 2.4]) } },
    ...road("service", ["service"], p.road, [[14.5, 0.8], [18, 7]], 14.5),
    ...road("minor", ["minor", "busway"], p.road, [[12, 0.5], [14, 2.2], [18, 14]], 12.5),
    ...road("tertiary", ["tertiary"], p.road, [[10, 0.6], [14, 3.4], [18, 18]], 11),
    ...road("secondary", ["secondary"], p.main, [[8, 0.5], [14, 4.4], [18, 21]], 9),
    ...road("primary", ["primary", "trunk"], p.main, [[5, 0.5], [10, 1.4], [14, 5.4], [18, 24]], 7),
    ...road("motorway", ["motorway"], p.motorway, [[4, 0.5], [10, 2], [14, 6], [18, 26]], 5),
    { id: "region-border", type: "line", ...from, "source-layer": "boundary", minzoom: 4, filter: all(["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]), paint: { "line-color": p.border, "line-opacity": 0.5, "line-width": 0.8, "line-dasharray": [3, 2] } },
    { id: "border", type: "line", ...from, "source-layer": "boundary", filter: all(["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]), layout: line, paint: { "line-color": p.border, "line-width": step([0, 0.5], [5, 1.2], [12, 2.4]) } },
    { id: "water-name", type: "symbol", ...from, "source-layer": "water_name", layout: { "text-field": name, "text-font": FONT, "text-size": step([2, 10], [8, 13]), "text-max-width": 6, "text-letter-spacing": 0.08 }, paint: { "text-color": p.waterText, "text-halo-color": p.water, "text-halo-width": 1 } },
    { id: "road-name", type: "symbol", ...from, "source-layer": "transportation_name", minzoom: 13, filter: ["!", is("path", "track", "service", "ferry")] as unknown as FilterSpecification, layout: { "symbol-placement": "line", "text-field": name, "text-font": FONT, "text-size": step([13, 10], [18, 13]), "symbol-spacing": 320 }, paint: { "text-color": p.quiet, "text-halo-color": p.halo, "text-halo-width": 1.2 } },
    {
      id: "poi", type: "symbol", ...from, "source-layer": "poi", minzoom: 14,
      filter: all(["has", "name"], ["in", ["get", "class"], ["literal", Object.keys(POI_CLASSES)]], ["<=", ["get", "rank"], ["step", ["zoom"], 3, 15, 10, 16, 30, 17, 2000]]),
      layout: {
        "icon-image": ["concat", "poi|", ["get", "class"]], "text-field": name, "text-font": FONT, "text-size": 11, "text-anchor": "top", "text-offset": [0, 0.8], "text-max-width": 8, "text-optional": true,
        "symbol-sort-key": ["get", "rank"], "icon-padding": 3,
      },
      paint: { "text-color": p.poi, "text-halo-color": p.halo, "text-halo-width": 1.2 },
    },
    outlineNames(p, false),
    place("area", ["suburb", "quarter", "neighbourhood"], [[11, 10], [16, 13]], 11.5, 16.5, { paint: { "text-color": p.quiet }, layout: { "text-letter-spacing": 0.05 } }),
    place("village", ["village", "hamlet"], [[9, 10], [15, 14]], 9.5, 17),
    place("town", ["town"], [[6, 10], [13, 16]], 6.5, 16),
    place("state", ["state", "province"], [[4, 9], [8, 12]], 4.5, 8.5, { paint: { "text-color": p.quiet }, layout: { "text-letter-spacing": 0.08 } }),
    place("city", ["city"], [[3, 10], [6, 13], [12, 20]], 3, 15, { layout: { "text-font": BOLD } }),
    place("country", ["country"], [[1, 10], [6, 17]], 1, 9, { layout: { "text-font": BOLD, "text-letter-spacing": 0.04 }, paint: { "text-color": p.quiet } }),
  ];
  return s;
}
