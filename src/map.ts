import {
  AttributionControl,
  type FilterSpecification,
  type GeoJSONSource,
  type LngLatLike,
  Map as GlMap,
  type MapMouseEvent,
  type MapTouchEvent,
  Popup,
  type MapGeoJSONFeature,
  type PointLike,
  type PositionAnchor,
  ScaleControl,
  setWorkerUrl,
  type StyleSpecification,
} from "maplibre-gl";
import type { Feature, FeatureCollection, MultiLineString, Point } from "geojson";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import worldText from "world-data";
import workerCode from "map-worker";
import type { LatLng } from "./geo";
import type { OsmId } from "./links";
import type { Place } from "./place";
import { categoryOfPoi } from "./poi";
import type { Found } from "./providers/found";
import { getJson } from "./providers/http";
import { categoryById, categoryOf, listOf, NO_LIST, type Settings } from "./settings-data";
import { type Area, contains, outside } from "./area";
import { Images } from "./images";
import { BOLD, type Look, OUTLINE_LAYERS, outlineStyle, rasterStyle, streetStyle } from "./style";

export interface Camera extends LatLng {
  zoom: number;
}

export interface MapEvents {
  place(path: string): void;
  /** A shop or sight of the background map was tapped. */
  poi(found: Found): void;
  /** Several places on the same spot were tapped. */
  group(paths: string[], event: MouseEvent): void;
  /** An empty part of the map was tapped. */
  empty(): void;
  /** Right-click, or press and hold. */
  menu(at: LatLng, event: MouseEvent | Touch, near: Found[]): void;
  moved(): void;
  offline(offline: boolean): void;
}

const collection = (features: Feature[] = []): FeatureCollection => ({ type: "FeatureCollection", features });
const point = (at: LatLng, properties: Record<string, unknown> = {}): Feature<Point> => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [at.lng, at.lat] } });

let world: Pick<Look, "world" | "borders" | "countries"> | null = null;
/** The outline of the world, unpacked when the first map opens. */
function readWorld(): Pick<Look, "world" | "borders" | "countries"> {
  if (world) return world;
  const { labels, topology } = JSON.parse(worldText) as { labels: [string, number, number, number][]; topology: Topology<{ c: GeometryCollection }> };
  world = {
    world: feature(topology, topology.objects.c) as FeatureCollection,
    // Only where two countries meet, so without the coast and the seam at 180°.
    borders: collection([{ type: "Feature", properties: {}, geometry: mesh(topology, topology.objects.c, (a, b) => a !== b) as MultiLineString }]),
    countries: collection(labels.map(([name, lng, lat, from]) => point({ lat, lng }, { name, from }))),
  };
  return world;
}

let started = false;
function start(): void {
  if (started) return;
  started = true;
  // ".cjs" makes MapLibre start a classic worker, which every web view that Obsidian runs in can do from a blob.
  setWorkerUrl(`${URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" }))}#worker.cjs`);
}

export const hasWebGL = (): boolean => {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
};

/** The number of a thing in the tiles is its OpenStreetMap id with one digit for its type at the end. */
export function osmOfTile(id: unknown): OsmId | undefined {
  const n = Number(id);
  const type = ({ 1: "node", 2: "way", 3: "relation" } as const)[(n % 10) as 1];
  return Number.isSafeInteger(n) && n > 10 && type ? { type, id: Math.floor(n / 10) } : undefined;
}

/** How long to press and hold. */
const HOLD = 500;
const DEEPEST = 20;
const BESIDE_PIN: Record<PositionAnchor, [number, number]> = {
  center: [0, 0], top: [0, 8], "top-left": [0, 8], "top-right": [0, 8], bottom: [0, -48], "bottom-left": [0, -48], "bottom-right": [0, -48], left: [20, -22], right: [-20, -22],
};

export class PlaceMap {
  private map!: GlMap;
  private images!: Images;
  private popup: Popup | null = null;
  private places: Place[] = [];
  private chosen: Place | null = null;
  private draft: LatLng | null = null;
  private area: Area | null = null;
  private me: LatLng | null = null;
  private offline = false;
  private loadedAt = 0;
  private menuAt = 0;
  private styleTurn = 0;
  /** The background map's layers with names, and what they show without an area. */
  private names = new Map<string, FilterSpecification | undefined>();

  constructor(private el: HTMLElement, private settings: Settings, private language: string, camera: Camera | null, private events: MapEvents) {
    start();
    this.images = this.newImages();
    this.map = new GlMap({
      container: el,
      center: camera ? [camera.lng, camera.lat] : [20, 25],
      // So that the whole earth fits.
      zoom: camera?.zoom ?? Math.max(0.3, Math.log2((Math.PI * 0.82 * Math.min(el.clientWidth, el.clientHeight)) / 512) || 1.4),
      minZoom: 0,
      maxZoom: DEEPEST,
      attributionControl: false,
      style: outlineStyle(this.look()),
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      rollEnabled: false,
      fadeDuration: 150,
    });
    // Obsidian would show the canvas's label as a tooltip.
    this.map.getCanvas().removeAttribute("aria-label");
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    this.map.addControl(new AttributionControl({ compact: false }), "bottom-left");
    this.map.addControl(new ScaleControl({ maxWidth: 90 }), "bottom-left");
    this.listen();
    void this.restyle();
  }

  private look(): Look {
    return { dark: document.body.hasClass("theme-dark"), globe: this.settings.globe, language: this.language, ...readWorld() };
  }

  private newImages(): Images {
    const css = getComputedStyle(this.el);
    const images = new Images({
      dark: document.body.hasClass("theme-dark"),
      font: css.getPropertyValue("--font-interface").trim() || "sans-serif",
      surface: css.getPropertyValue("--background-primary").trim() || "#fff",
      text: css.getPropertyValue("--text-normal").trim() || "#222",
    });
    images.poiIcon = (id) => categoryById(this.settings, id).icon;
    return images;
  }

  /** Builds the background again, for another map, theme or language. The camera stays. */
  async restyle(settings = this.settings, language = this.language): Promise<void> {
    this.settings = settings;
    this.language = language;
    const turn = ++this.styleTurn;
    const look = this.look();
    let style: StyleSpecification = outlineStyle(look);
    const images = this.newImages();
    await images.load([...settings.categories.map((c) => c.icon), "map-pin", "plus"]);
    const custom = settings.customUrl.trim();
    let failed = false;
    let theirs = false;
    if (settings.baseMap === "streets") style = streetStyle(look);
    else if (settings.baseMap === "osm") style = rasterStyle(look);
    else if (settings.baseMap === "custom" && custom) {
      const credit = settings.customAttribution.trim();
      if (/\.(pbf|mvt)\b/.test(custom)) style = streetStyle(look, custom, credit);
      else if (custom.includes("{z}")) style = rasterStyle(look, custom, credit);
      else {
        try {
          const got = await getJson<StyleSpecification>(custom);
          if (got.layers && got.sources) {
            style = { ...got, projection: { type: look.globe ? "globe" : "mercator" } };
            theirs = true;
          }
        } catch {
          failed = true;
        }
      }
    }
    if (turn !== this.styleTurn) return;
    this.loadedAt = 0;
    this.setOffline(failed);
    // Someone else's style may write its filters in another way. There the blank part simply covers the names.
    this.names = new Map(theirs ? [] : style.layers.flatMap((l) => (l.type === "symbol" ? [[l.id, l.filter] as const] : [])));
    this.images = images;
    this.map.setStyle(this.withPlaces(style), { diff: false });
  }

  private withPlaces(style: StyleSpecification): StyleSpecification {
    const { lists } = this.settings;
    const colors = [...lists.map((l) => (/^#[0-9a-f]{6}$/i.test(l.color) ? l.color : NO_LIST)), NO_LIST];
    const dark = document.body.hasClass("theme-dark");
    const text = { "text-color": dark ? "#eceef2" : "#24272e", "text-halo-color": dark ? "#17191d" : "#ffffff", "text-halo-width": 2 };
    const single: FilterSpecification = ["!", ["has", "point_count"]];
    // The name stands on whichever side there is room.
    const label = {
      "text-field": ["get", "name"], "text-font": ["sans-serif"], "text-size": 13, "text-max-width": 9, "text-optional": true,
      "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 1.35, "text-justify": "auto",
    };
    const firstNames = this.names.size ? style.layers.findIndex((l) => l.type === "symbol") : style.layers.length;
    return {
      ...style,
      sources: {
        ...style.sources,
        places: {
          type: "geojson",
          data: this.features(),
          cluster: true,
          clusterRadius: 30,
          clusterMaxZoom: DEEPEST,
          maxzoom: DEEPEST + 1,
          clusterProperties: Object.fromEntries(colors.map((_, i) => [`l${i}`, ["+", ["case", ["==", ["get", "list"], i], 1, 0]]])),
        },
        chosen: { type: "geojson", data: collection() },
        draft: { type: "geojson", data: collection() },
        me: { type: "geojson", data: collection() },
        outside: { type: "geojson", data: collection() },
        edge: { type: "geojson", data: collection(), attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      },
      layers: [
        ...style.layers.slice(0, firstNames),
        { id: "outside", type: "fill", source: "outside", paint: { "fill-color": this.paper(), "fill-antialias": false } },
        { id: "edge", type: "line", source: "edge", layout: { "line-join": "round", visibility: "none" }, paint: { "line-color": "#e0533d", "line-width": 2.5 } },
        ...style.layers.slice(firstNames),
        { id: "me-halo", type: "circle", source: "me", paint: { "circle-radius": 16, "circle-color": "#3b7dd8", "circle-opacity": 0.2 } },
        { id: "me", type: "circle", source: "me", paint: { "circle-radius": 6.5, "circle-color": "#3b7dd8", "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } },
        {
          id: "dots",
          type: "symbol",
          source: "places",
          filter: single,
          layout: { "icon-image": ["get", "image"], "icon-allow-overlap": true, "icon-padding": 0, ...(this.settings.labels ? label : {}) },
          paint: text,
        },
        {
          id: "groups",
          type: "symbol",
          source: "places",
          filter: ["has", "point_count"],
          layout: {
            // In twelfths, so that there aren't more pictures than needed.
            "icon-image": ["concat", "group|", ["get", "point_count"], ...colors.flatMap((c, i) => [`|${c}:`, ["ceil", ["*", 12, ["/", ["get", `l${i}`], ["get", "point_count"]]]]])],
            "icon-allow-overlap": true,
          },
        },
        { id: "draft", type: "symbol", source: "draft", layout: { "icon-image": ["get", "image"], "icon-anchor": "bottom", "icon-offset": [0, 3], "icon-allow-overlap": true } },
        {
          id: "chosen",
          type: "symbol",
          source: "chosen",
          layout: { "icon-image": ["get", "image"], "icon-anchor": "bottom", "icon-offset": [0, 3], "icon-allow-overlap": true, "text-field": ["get", "name"], "text-font": BOLD, "text-size": 13, "text-max-width": 9, "text-anchor": "top", "text-offset": [0, 0.3], "text-allow-overlap": true },
          paint: text,
        },
      ] as StyleSpecification["layers"],
    };
  }

  private image(p: Place, kind: "dot" | "pin"): string {
    const color = listOf(this.settings, p.status)?.color ?? NO_LIST;
    const icon = categoryOf(this.settings, p.category)?.icon ?? "map-pin";
    return `${kind}|${/^#[0-9a-f]{6}$/i.test(color) ? color : NO_LIST}|${icon}|${p.favourite ? 1 : ""}`;
  }

  private features(): FeatureCollection {
    const { lists } = this.settings;
    const index = new Map(lists.map((l, i) => [l.name.toLowerCase(), i]));
    return collection(
      this.places
        .filter((p) => p.path !== this.chosen?.path)
        .map((p) => point(p, { path: p.path, name: p.name, image: this.image(p, "dot"), list: index.get(p.status.toLowerCase()) ?? lists.length }))
    );
  }

  private put(source: string, data: FeatureCollection): void {
    void (this.map.getSource(source) as GeoJSONSource | undefined)?.setData(data);
  }

  setPlaces(places: Place[], chosen: Place | null): void {
    this.places = places;
    this.chosen = chosen;
    this.put("places", this.features());
    this.filterNames();
    this.put("chosen", collection(chosen ? [point(chosen, { path: chosen.path, name: chosen.name, image: this.image(chosen, "pin") })] : []));
  }

  /** Leaves out names outside of the area, and the background map's own signs for places that have a dot already. */
  private filterNames(): void {
    const ids = this.places.concat(this.chosen ?? []).flatMap((p) => (p.osm ? [p.osm.id * 10 + { node: 1, way: 2, relation: 3 }[p.osm.type]] : []));
    for (const [layer, filter] of this.names) {
      const all = [
        ...(filter ? [filter] : []),
        ...(layer === "poi" && ids.length ? [["!", ["in", ["id"], ["literal", ids.sort((a, b) => a - b)]]]] : []),
        ...(this.area ? [["within", { type: "MultiPolygon", coordinates: this.area.polygons }]] : []),
      ];
      this.map.setFilter(layer, all.length ? (["all", ...all] as FilterSpecification) : null);
    }
  }

  /** The colour of the page behind the map. */
  private paper(): string {
    return getComputedStyle(this.el).backgroundColor.replace(/^rgba\(0, 0, 0, 0\)$/, document.body.hasClass("theme-dark") ? "#1e1e1e" : "#ffffff");
  }

  /** Only this area, with everything around it blank. */
  setArea(area: Area | null): void {
    this.area = area;
    this.filterNames();
    this.put("outside", collection(area ? [{ type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates: outside(area) } }] : []));
    // Hidden without an area, so that its source isn't credited then.
    if (this.map.getLayer("edge")) this.map.setLayoutProperty("edge", "visibility", area ? "visible" : "none");
    this.put("edge", collection(area ? [{ type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates: area.polygons } }] : []));
  }

  fitArea({ box: [w, s, e, n] }: Area, padding: { top: number; bottom: number; left: number; right: number }): void {
    this.map.fitBounds([[w, s], [e, n]], { padding, maxDuration: 2200 });
  }

  /** Where something that isn't saved yet is. */
  setDraft(at: LatLng | null): void {
    this.draft = at;
    this.put("draft", collection(at ? [point(at, { image: "pin|#e0533d|plus|" })] : []));
  }

  setMe(at: LatLng | null): void {
    this.me = at;
    this.put("me", collection(at ? [point(at)] : []));
  }

  private listen(): void {
    const { map } = this;
    map.on("style.load", () => {
      this.setPlaces(this.places, this.chosen);
      this.setDraft(this.draft);
      this.setMe(this.me);
      this.setArea(this.area);
      if (this.offline) this.showOutline(true);
    });
    // Not the event "styleimagemissing": the map goes on without waiting for that, and some pictures would be left out.
    map.setMissingStyleImageResolver((id) => {
      const image = map.hasImage(id) ? null : this.images.draw(id);
      if (image) map.addImage(id, image, { pixelRatio: this.images.ratio });
    });
    map.on("moveend", () => this.events.moved());
    map.on("click", (e) => this.click(e));
    map.on("contextmenu", (e) => this.menu(e.lngLat, e.point, e.originalEvent));
    map.on("mousemove", (e) => {
      map.getCanvas().style.cursor = this.hit(e.point, ["dots", "groups", "chosen", "poi"], 0) ? "pointer" : "";
    });
    this.holdToAdd();
    // A tile that arrives means there is a connection. One that doesn't, for a while, that there isn't.
    map.on("data", (e) => {
      const { dataType, sourceId, tile } = e as unknown as { dataType: string; sourceId?: string; tile?: { state?: string } };
      if (dataType !== "source" || sourceId !== "tiles" || tile?.state !== "loaded") return;
      this.loadedAt = Date.now();
      this.setOffline(false);
    });
    map.on("error", (e) => {
      const { sourceId, error } = e as unknown as { sourceId?: string; error?: Error & { status?: number } };
      if (sourceId !== "tiles" && !/tiles|planet/i.test(error?.message ?? "")) return console.warn("My Places:", error?.message);
      if (error?.status === 404) return;
      if (Date.now() - this.loadedAt > 4000) this.setOffline(true);
    });
  }

  private setOffline(offline: boolean): void {
    if (offline === this.offline) return;
    this.offline = offline;
    this.showOutline(offline);
    this.events.offline(offline);
  }

  private showOutline(on: boolean): void {
    if (this.settings.baseMap === "outline" || !this.map.getLayer("world-land")) return;
    const raster = this.map.getSource("tiles")?.type === "raster";
    for (const id of OUTLINE_LAYERS) {
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, "visibility", on || (raster && id !== "world-names") ? "visible" : "none");
    }
    // The street map's background is land. Around the outline it has to be the sea.
    if (!raster) this.map.setPaintProperty("background", "background-color", on ? outlineStyle(this.look()).layers[0].paint!["background-color" as never] : streetStyle(this.look()).layers[0].paint!["background-color" as never]);
  }

  private hit(at: { x: number; y: number }, layers: string[], reach = 8) {
    const box: [PointLike, PointLike] = [[at.x - reach, at.y - reach], [at.x + reach, at.y + reach]];
    const present = layers.filter((l) => this.map.getLayer(l));
    return present.length ? this.map.queryRenderedFeatures(box, { layers: present })[0] : undefined;
  }

  private click(e: MapMouseEvent): void {
    if (Date.now() - this.menuAt < 400) return;
    const own = this.hit(e.point, ["chosen", "dots", "groups"], 4);
    if (own?.properties.point_count) {
      return void this.openGroup(own, e.originalEvent);
    }
    if (own) return this.events.place(own.properties.path as string);
    const poi = this.pois(e.point, 10)[0];
    if (poi) this.events.poi(poi);
    else this.events.empty();
  }

  /** Goes closer until the group falls apart. Places on the very same spot never do, so those are listed. */
  private async openGroup(group: MapGeoJSONFeature, event: MouseEvent): Promise<void> {
    const source = this.map.getSource("places") as GeoJSONSource;
    const id = group.properties.cluster_id as number;
    const zoom = await source.getClusterExpansionZoom(id);
    if (zoom <= DEEPEST) return void this.map.easeTo({ center: (group.geometry as Point).coordinates as [number, number], zoom: Math.min(zoom + 0.3, DEEPEST) });
    const places = await source.getClusterLeaves(id, 30, 0);
    this.events.group(places.map((p) => p.properties!.path as string), event);
  }

  /** Named things of the background map around a point, the nearest first. */
  private pois(at: { x: number; y: number }, reach: number): Found[] {
    if (!this.map.getLayer("poi")) return [];
    const box: [PointLike, PointLike] = [[at.x - reach, at.y - reach], [at.x + reach, at.y + reach]];
    const seen = new Set<string>();
    return this.map
      .queryRenderedFeatures(box, { layers: ["poi"] })
      .map((f) => {
        const [lng, lat] = (f.geometry as Point).coordinates;
        const p = this.map.project([lng, lat]);
        return { f, lat, lng, far: Math.hypot(p.x - at.x, p.y - at.y) };
      })
      .sort((a, b) => a.far - b.far)
      .flatMap(({ f, lat, lng }): Found[] => {
        const p = f.properties as Record<string, string>;
        const name = p[`name:${this.language}`] ?? p["name:latin"] ?? p.name;
        if (!name || seen.has(name) || (this.area && !contains(this.area, { lat, lng }))) return [];
        seen.add(name);
        return [{ name, lat, lng, kind: categoryOfPoi(p.class, p.subclass), address: "", city: "", country: "", osm: osmOfTile(f.id) }];
      });
  }

  /** What the map shows around a spot, once it is there. Null if this background map can't tell. */
  async around(at: LatLng): Promise<Found[] | null> {
    if (!this.map.getLayer("poi") || this.offline) return null;
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 6000);
      this.map.once("idle", () => resolve());
    });
    return this.pois(this.map.project([at.lng, at.lat]), 90).slice(0, 5);
  }

  private menu(at: LatLng, p: { x: number; y: number }, event: MouseEvent | Touch): void {
    // On Android, pressing and holding also counts as a right-click.
    if (Date.now() - this.menuAt < 1000) return;
    this.menuAt = Date.now();
    this.events.menu({ lat: at.lat, lng: ((((at.lng + 180) % 360) + 360) % 360) - 180 }, event, this.pois(p, 45).slice(0, 4));
  }

  /** iPhones have no right-click event for this, so the time is taken here. */
  private holdToAdd(): void {
    let timer = 0;
    let from: { x: number; y: number } | null = null;
    const stop = () => window.clearTimeout(timer);
    this.map.on("touchstart", (e: MapTouchEvent) => {
      stop();
      if (e.points.length !== 1) return;
      from = e.point;
      const touch = e.originalEvent.touches[0];
      timer = window.setTimeout(() => this.menu(e.lngLat, e.point, touch), HOLD);
    });
    this.map.on("touchmove", (e: MapTouchEvent) => {
      if (!from || e.points.length !== 1 || Math.hypot(e.point.x - from.x, e.point.y - from.y) > 8) stop();
    });
    this.map.on("touchend", stop);
    this.map.on("touchcancel", stop);
  }

  /** Shows something in a bubble next to a place. */
  showPopup(at: LatLng, content: HTMLElement, onClose: () => void): void {
    this.closePopup();
    const popup = new Popup({ closeButton: false, closeOnClick: false, maxWidth: "none", offset: BESIDE_PIN, className: "mp-popup", focusAfterOpen: false })
      .setLngLat([at.lng, at.lat])
      .setDOMContent(content)
      .addTo(this.map);
    popup.on("close", () => {
      if (this.popup !== popup) return;
      this.popup = null;
      onClose();
    });
    this.popup = popup;
  }

  closePopup(): void {
    const popup = this.popup;
    this.popup = null;
    popup?.remove();
  }

  get camera(): Camera {
    const { lng, lat } = this.map.getCenter();
    return { lat, lng, zoom: this.map.getZoom() };
  }

  goTo(at: LatLng, zoom?: number, padding: { top?: number; bottom?: number } = {}): void {
    // Not the map's own padding, which would stay after this.
    const offset: [number, number] = [0, ((padding.top ?? 0) - (padding.bottom ?? 0)) / 2];
    this.map.flyTo({ center: [at.lng, at.lat] as LngLatLike, zoom: zoom ?? Math.max(this.map.getZoom(), 17), offset, maxDuration: 2200 });
  }

  zoomBy(step: number): void {
    this.map.zoomTo(this.map.getZoom() + step, { duration: 250 });
  }

  resize(): void {
    this.map.resize();
  }

  /** For tests in the real app. */
  get gl(): GlMap {
    return this.map;
  }

  destroy(): void {
    this.styleTurn++;
    this.closePopup();
    this.map.remove();
  }
}
