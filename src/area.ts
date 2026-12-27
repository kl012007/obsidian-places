import type { LatLng } from "./geo";
import type { OsmId } from "./links";

/** The boundary of a city or district, to show it by itself. */
export interface Area {
  osm: OsmId;
  name: string;
  /** Polygons, each with its outer ring first and then its holes, as pairs of longitude and latitude. */
  polygons: [number, number][][][];
  /** West, south, east, north */
  box: [number, number, number, number];
}

export const areaKey = ({ type, id }: OsmId): string => `${type}/${id}`;

/** An answer's outline as an area. Points and lines have no inside. */
export function readArea(osm: OsmId, name: string, geometry: { type?: string; coordinates?: unknown } | undefined): Area | null {
  const polygons = (geometry?.type === "Polygon" ? [geometry.coordinates] : geometry?.type === "MultiPolygon" ? geometry.coordinates : []) as Area["polygons"];
  if (!polygons.length) return null;
  // Five decimals are about a metre.
  const short = (v: number) => Math.round(v * 1e5) / 1e5;
  const rounded = polygons.map((rings) => rings.map((ring) => ring.map(([x, y]): [number, number] => [short(x), short(y)])));
  const box: Area["box"] = [180, 90, -180, -90];
  for (const [outer] of rounded) {
    for (const [x, y] of outer) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
  }
  return { osm, name, polygons: rounded, box };
}

const inRing = (ring: [number, number][], { lat, lng }: LatLng): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

export function contains(area: Pick<Area, "polygons" | "box">, at: LatLng): boolean {
  const [w, s, e, n] = area.box;
  if (at.lng < w || at.lng > e || at.lat < s || at.lat > n) return false;
  return area.polygons.some(([outer, ...holes]) => inRing(outer, at) && !holes.some((h) => inRing(h, at)));
}

/** Everything but the area: the whole world, with the area cut out of it. */
export const outside = (area: Pick<Area, "polygons">): [number, number][][][] => [
  [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ...area.polygons.map(([outer]) => outer)],
  // Holes in the area are outside too.
  ...area.polygons.flatMap(([, ...holes]) => holes.map((h) => [h])),
];

/** How exact a boundary has to be, in degrees, for something this many degrees wide. */
export const exactness = (size = 0.5): number => Number(Math.min(0.01, Math.max(0.00003, size / 2500)).toPrecision(2));
