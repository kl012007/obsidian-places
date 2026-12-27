import { getLanguage } from "obsidian";
import type { Area } from "../area";
import { distance, type LatLng } from "../geo";
import { type Linked, type OsmId, parseLink, parsePage } from "../links";
import type { Draft } from "../place";
import { categoryById, type Settings } from "../settings-data";
import type { Found } from "./found";
import { getText } from "./http";
import { boundaryNominatim, lookUpNominatim, reverseNominatim, searchNominatim } from "./nominatim";
import { lookUpOverpass, nearbyOverpass } from "./overpass";
import { searchPhoton } from "./photon";
import { type Article, articleNear, articleOf } from "./wikipedia";

export type { Found } from "./found";

/** Everything that asks a server goes through here. */
export class Providers {
  /** After a server didn't answer, it is left alone for a while. */
  private resting = 0;

  constructor(private settings: () => Settings) {}

  get language(): string {
    return this.settings().language.trim().toLowerCase() || getLanguage().split("-")[0] || "en";
  }

  /** Whether there are results while typing. */
  get whileTyping(): boolean {
    return this.settings().search === "photon" && Date.now() > this.resting;
  }

  async suggest(query: string, near: (LatLng & { zoom: number }) | null, stale: () => boolean): Promise<Found[]> {
    try {
      return await searchPhoton(this.settings().photonUrl, query, near && near.zoom > 5 ? near : null, this.language, { stale });
    } catch (e) {
      if ((e as Error).message !== "stale") this.resting = Date.now() + 5 * 60_000;
      throw e;
    }
  }

  /** For when someone presses Enter. */
  search(query: string, near: (LatLng & { zoom: number }) | null): Promise<Found[]> {
    return searchNominatim(this.settings().nominatimUrl, query, near, this.language);
  }

  /** What a place in OpenStreetMap is, from whichever server answers. */
  async lookUp(osm: OsmId): Promise<Found | null> {
    const { details, nominatimUrl, overpassUrl } = this.settings();
    if (details === "off") return null;
    const ask = [() => lookUpNominatim(nominatimUrl, osm, this.language), () => lookUpOverpass(overpassUrl, osm, this.language)];
    if (details === "overpass") ask.reverse();
    return ask[0]().catch((first) =>
      ask[1]().catch(() => {
        throw first;
      })
    );
  }

  /** What the settings call the category of something from the map. */
  categoryName(f: Pick<Found, "kind">): string {
    return categoryById(this.settings(), f.kind).name;
  }

  boundary(osm: OsmId, name: string, size?: number): Promise<Area | null> {
    return boundaryNominatim(this.settings().nominatimUrl, osm, name, size, this.language);
  }

  /** The address of a spot. */
  async addressAt(at: LatLng): Promise<Found | null> {
    return this.settings().details === "off" ? null : reverseNominatim(this.settings().nominatimUrl, at, this.language);
  }

  async nearby(at: LatLng): Promise<Found[]> {
    return this.settings().details === "off" ? [] : nearbyOverpass(this.settings().overpassUrl, at, 60, this.language);
  }

  /** The article about a place. Without a link to one, only sights and the like are looked for by name. */
  async article(f: Pick<Found, "name" | "lat" | "lng" | "kind" | "wikidata" | "wikipedia">): Promise<Article | null> {
    if (!this.settings().wikipedia) return null;
    const languages = [...new Set([this.language, "en"])];
    if (f.wikidata || f.wikipedia) return articleOf(f.wikidata, f.wikipedia, languages);
    return ["sight", "museum", "nature", "city"].includes(f.kind) && f.name ? articleNear(f.name, f, languages) : null;
  }

  /** Where a short Google Maps link leads. */
  async follow(link: string): Promise<Linked | null> {
    return parsePage(await getText(link.trim())) ?? parseLink(link);
  }

  /** The place a link means. One without its id is searched for by name, and has to be near the spot if there is one. */
  async locate(linked: Linked): Promise<Found | null> {
    if (linked.osm) {
      const found = await this.lookUp(linked.osm).catch(() => null);
      if (found) return found;
    }
    const { at, name } = linked;
    if (!name || this.settings().search === "off") return null;
    const found = await this.search(name, at && { ...at, zoom: 15 });
    return found.find((f) => !at || distance(f, at) < 300) ?? null;
  }

  /** All that can be found out about a place, for a note. Never fails: what isn't found is left out. */
  async draft(found: Found): Promise<Draft> {
    let f = found;
    if (f.osm && !f.complete) {
      const more = await this.lookUp(f.osm).catch(() => null);
      if (more) {
        const known = Object.fromEntries(Object.entries(more).filter(([, v]) => v !== undefined && v !== ""));
        f = { ...f, ...known, name: f.name || more.name, kind: f.kind === "other" ? more.kind : f.kind };
        // The spot from the map stays, unless it was only a rough one.
        if (distance(found, more) < 500) Object.assign(f, { lat: found.lat, lng: found.lng });
      }
    }
    return toDraft(f, await this.article(f).catch(() => null), this.settings());
  }
}

export const toDraft = (f: Found, article: Article | null, settings: Settings): Draft => ({
  name: f.name,
  lat: f.lat,
  lng: f.lng,
  category: categoryById(settings, f.kind).name,
  address: f.address,
  city: f.city,
  country: f.country,
  website: f.website,
  phone: f.phone,
  hours: f.hours,
  cuisine: f.cuisine,
  wheelchair: f.wheelchair,
  osm: f.osm,
  image: article?.image,
  wikipedia: article?.link,
  description: article?.description,
});
