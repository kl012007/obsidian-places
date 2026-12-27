import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { Providers } from "../src/providers";
import { getText, setVersion } from "../src/providers/http";
import { kindOf } from "../src/providers/found";
import { readNominatim } from "../src/providers/nominatim";
import { readOverpass } from "../src/providers/overpass";
import { readPhoton } from "../src/providers/photon";
import { readSummary, apart, shorten } from "../src/providers/wikipedia";
import { DEFAULTS, type Settings } from "../src/settings-data";
import { answers, asked } from "./obsidian";

const text = (name: string) => readFileSync(`tests/fixtures/${name}`, "utf8");
const json = (name: string) => JSON.parse(text(name));
const towerAnswer = () => { const d = json("nominatim-search2.json"); return Array.isArray(d) ? d : [d]; };

beforeEach(() => {
  answers.clear();
  asked.length = 0;
  setVersion("1.2.3");
});

describe("reading answers", () => {
  it("Nominatim (recorded)", () => {
    expect(readNominatim(towerAnswer()[0])).toMatchObject({
      name: "Galata Tower", kind: "sight", city: "Istanbul", country: "Turkey", address: "Büyük Hendek Caddesi, Kuledibi, Beyoğlu, 34420",
      osm: { type: "way", id: 23236783 }, phone: "+90 212 293 81 80", hours: "09:00-20:30", wikidata: "Q91274", website: "https://muze.gen.tr/muze-detay/galatakulesi",
    });
  });

  it("takes the grounds of a palace for a sight, but not a park named after one", () => {
    expect(kindOf({}, "leisure", "park", "Dolmabahçe Palace")).toBe("sight");
    expect(kindOf({}, "leisure", "park", "Dolmabahçe Sarayı")).toBe("sight");
    expect(kindOf({}, "leisure", "park", "Château de Chantilly")).toBe("sight");
    expect(kindOf({}, "leisure", "park", "Palace Park")).toBe("nature");
    expect(kindOf({}, "tourism", "hotel", "Çırağan Palace")).toBe("hotel");
  });

  it("Photon (written after its documentation)", () => {
    const [tower, berlin, house, ...rest] = readPhoton(json("made-photon.json"));
    expect(rest).toEqual([]);
    expect(tower).toMatchObject({ name: "Galata Tower", city: "Istanbul", address: "Büyük Hendek Caddesi, Beyoğlu", osm: { type: "way", id: 23236783 } });
    expect(berlin).toMatchObject({ name: "Berlin", kind: "city", city: "Berlin" });
    expect(berlin.size).toBeCloseTo(0.67, 2);
    expect(house).toMatchObject({ name: "Torstraße 1", address: "" });
  });

  it("Overpass (written after its documentation)", () => {
    const [museum, cafe, kiosk] = readOverpass(json("made-overpass.json"), "en");
    expect(museum).toMatchObject({ name: "Museum of Things", kind: "museum", lat: 41.0262, address: "Uzun Sokak 4", city: "Istanbul" });
    expect(cafe).toMatchObject({ kind: "cafe", cuisine: "coffee shop, breakfast", phone: "+90 1", website: "https://kahve.example", hours: "24/7" });
    expect(kiosk.name).toBe("");
  });

  it("Wikipedia (recorded)", () => {
    expect(readSummary(json("wiki-summary.json"))).toMatchObject({ title: "Galata Tower", link: "https://en.wikipedia.org/wiki/Galata_Tower" });
    expect(readSummary({ title: "x", extract: "x", type: "disambiguation" })).toBeNull();
    expect(shorten(`${"St. Paul is a church in the old town. ".repeat(20)}`, 90)).toBe("St. Paul is a church in the old town. St. Paul is a church in the old town.");
    expect(apart("Louvre", "Louvre Museum")).toBe(1);
    expect(apart("Şişhane station", "Galata Tower")).toBe(Infinity);
  });
});

describe("asking servers", () => {
  const providers = (change: Partial<Settings> = {}) => new Providers(() => ({ ...DEFAULTS(), language: "en", ...change }));

  it("says only what the plugin is, and asks the same thing once", async () => {
    answers.set(/one\.example/, { text: "yes" });
    await getText("https://one.example/a");
    await getText("https://one.example/a");
    expect(asked).toHaveLength(1);
    expect(asked[0].headers).toEqual({ "User-Agent": "obsidian-my-places/1.2.3" });
  });

  it("asks Nominatim once a second at most", async () => {
    answers.set(/nominatim/, { text: "[]" });
    const p = providers();
    await Promise.all([p.search("first", null), p.search("second", null)]);
    expect(asked[1].at - asked[0].at).toBeGreaterThanOrEqual(1090);
  });

  it("goes on after an error", async () => {
    answers.set(/two\.example\/bad/, { status: 429, text: "" });
    answers.set(/two\.example\/good/, { text: "ok" });
    await expect(getText("https://two.example/bad")).rejects.toThrow();
    expect(await getText("https://two.example/good")).toBe("ok");
  });

  it("puts a place together from several servers", async () => {
    answers.set(/nominatim.*lookup/, { text: JSON.stringify(towerAnswer()) });
    answers.set(/wikidata/, { text: text("made-wikidata.json") });
    answers.set(/wikipedia/, { text: text("wiki-summary.json") });
    const draft = await providers().draft({ name: "Galata Kulesi", lat: 41.0257, lng: 28.9742, kind: "other", address: "", city: "", country: "", osm: { type: "way", id: 23236783 } });
    expect(draft).toMatchObject({ name: "Galata Kulesi", lat: 41.0257, category: "Sight", city: "Istanbul", wikipedia: "https://en.wikipedia.org/wiki/Galata_Tower" });
    expect(draft.image).toContain("upload.wikimedia.org");
  });

  it("finds an article by name and spot (recorded)", async () => {
    answers.set(/geosearch/, { text: text("wiki-geo.json") });
    answers.set(/summary\/Neve_Shalom_Synagogue$/, { text: JSON.stringify({ title: "Neve Shalom Synagogue", extract: "A synagogue." }) });
    const at = { lat: 41.0256, lng: 28.9741, kind: "sight" };
    expect((await providers().article({ ...at, name: "Neve Şalom Synagogue" }))?.title ?? null).toBeNull();
    expect((await providers().article({ ...at, name: "Neve Shalom Synagogue" }))?.title).toBe("Neve Shalom Synagogue");
    expect(await providers().article({ ...at, name: "Neve Shalom Synagogue", kind: "restaurant" })).toBeNull();
  });

  it("finds what a link with a name and a spot means, unless it is elsewhere", async () => {
    answers.set(/nominatim.*search/, { text: JSON.stringify(towerAnswer()) });
    const p = providers();
    expect(await p.locate({ name: "Galata Kulesi", at: { lat: 41.0257, lng: 28.9742 } })).toMatchObject({ hours: "09:00-20:30" });
    expect(await p.locate({ name: "Galata Kulesi", at: { lat: 48, lng: 2 } })).toBeNull();
  });

  it("asks nobody if that is switched off", async () => {
    const p = providers({ search: "off", details: "off", wikipedia: false });
    expect(await p.draft({ name: "x", lat: 1, lng: 1, kind: "sight", address: "", city: "", country: "", osm: { type: "node", id: 1 } })).toMatchObject({ name: "x" });
    expect(await p.addressAt({ lat: 1, lng: 1 })).toBeNull();
    expect(await p.nearby({ lat: 1, lng: 1 })).toEqual([]);
    expect(await p.locate({ at: null, name: "x" })).toBeNull();
    expect(asked).toEqual([]);
  });

  it("does without the rest when servers fail", async () => {
    answers.set(/./, { status: 500, text: "" });
    expect(await providers().draft({ name: "x", lat: 2, lng: 2, kind: "sight", address: "", city: "", country: "", osm: { type: "node", id: 2 } })).toMatchObject({ name: "x", lat: 2 });
  });

  it("finds the boundary of a city that is a point", async () => {
    answers.set(/nominatim.*search/, { text: JSON.stringify([{ lat: "1", lon: "1", geojson: { type: "Point", coordinates: [1, 1] } }, { lat: "1", lon: "1", geojson: { type: "Polygon", coordinates: [[[0, 0], [2, 0], [2, 2], [0, 0]]] } }]) });
    expect((await providers().boundary({ type: "node", id: 9 }, "Town"))?.box).toEqual([0, 0, 2, 2]);
    expect(asked[0].url).toContain("polygon_geojson=1");
  });
});
