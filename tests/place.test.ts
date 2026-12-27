import { describe, expect, it } from "vitest";
import { fileName, fillMissing, fillTemplate, matches, NO_FILTER, passes, readDates, readPlace, sortPlaces, toProperties } from "../src/place";
import { categoryOfPoi, categoryOfTag } from "../src/poi";
import { categoryById, DEFAULTS, readSettings } from "../src/settings-data";
import { tableFile } from "../src/table-file";
import { showDate, hourLines } from "../src/ui";

const settings = DEFAULTS();
const read = (name: string, p: Record<string, unknown>) => readPlace(`Places/${name}.md`, { coordinates: "41, 29", ...p }, 0, settings)!;

describe("places", () => {
  it("reads a note", () => {
    const p = read("Çiya", { status: "Been", category: "restaurant", favourite: true, "score food": 9, "score service": 7, score: 1, visited: ["2025-05-01", "2026-01-02T10:00"], tags: "kebab, #cheap", source: "https://www.openstreetmap.org/node/5" });
    expect(p).toMatchObject({ name: "Çiya", lat: 41, lng: 29, favourite: true, score: 8.2, visited: ["2026-01-02", "2025-05-01"], tags: ["kebab", "cheap"], osm: { type: "node", id: 5 } });
  });

  it("needs coordinates", () => {
    expect(readPlace("a.md", { status: "Been" }, 0, settings)).toBeNull();
    expect(readPlace("a.md", { coordinates: "somewhere" }, 0, settings)).toBeNull();
    expect(readPlace("a.md", undefined, 0, settings)).toBeNull();
  });

  it("takes the property score if no row is filled in", () => {
    expect(read("a", { score: 8 }).score).toBe(8);
    expect(read("a", { score: 8, category: "Bar", "score drinks": 6 }).score).toBe(6);
  });

  it("writes what it can read", () => {
    const draft = { name: "x", lat: 41.5, lng: 29.25, status: "Been", category: "Café", favourite: true, hours: "Mo-Su 10:00-20:00", visited: ["2025-01-01"], osm: { type: "way", id: 7 } as const, tags: ["a"], city: "" };
    const p = toProperties(draft);
    expect(p).not.toHaveProperty("city");
    expect(readPlace("x.md", p, 0, settings)).toMatchObject({ ...draft, city: "" });
  });

  it("only fills in what is missing", () => {
    const p: Record<string, unknown> = { coordinates: "1, 1", status: "Been", phone: "123", website: "" };
    expect(fillMissing(p, { name: "x", lat: 2, lng: 2, status: "Want to go", phone: "999", website: "https://a.example", city: "Berlin" })).toBe(2);
    expect(p).toEqual({ coordinates: "1, 1", status: "Been", phone: "123", website: "https://a.example", city: "Berlin" });
  });

  it("makes file names that every system accepts", () => {
    expect(fileName("AC/DC: Café? #1")).toBe("AC DC Café 1");
    expect(fileName("...")).toBe("Place");
    expect(fileName("[[Bar]]")).toBe("Bar");
  });

  it("fills in the template once", () => {
    const text = fillTemplate("{{name}}, {{date}}\n\n{{description}}\n\n\n{{other}}", { name: "Tower $&", lat: 0, lng: 0, description: "Old.\nTall.", wikipedia: "https://w.example" }, "2026-01-01");
    expect(text).toBe("Tower $&, 2026-01-01\n\n> Old. Tall.\n> — [Wikipedia](https://w.example), CC BY-SA\n\n{{other}}");
  });

  it("reads dates", () => {
    expect(readDates("2025-05-01, 2024, nonsense, 2025-05-01")).toEqual(["2025-05-01", "2024"]);
    expect(readDates(undefined)).toEqual([]);
    expect(showDate("2025-05-01")).toBe("May 1, 2025");
    expect(showDate("2025")).toBe("2025");
  });

  it("filters and sorts", () => {
    const a = read("Karaköy Güllüoğlu", { status: "Been", category: "Café", score: 9, city: "Istanbul", visited: "2024-01-01" });
    const b = read("Bar 10", { status: "Want to go", category: "Bar", favourite: true });
    const c = read("Bar 9", { status: "Been", category: "Bar", score: 6, visited: "2025-01-01" });
    const all = [a, b, c];
    const names = (f: object) => all.filter((p) => passes(p, { ...NO_FILTER(), ...f })).map((p) => p.name);
    expect(names({ lists: ["Been"] })).toEqual(["Karaköy Güllüoğlu", "Bar 9"]);
    expect(names({ lists: ["Been", "Want to go"], category: "Bar" })).toEqual(["Bar 10", "Bar 9"]);
    expect(names({ favourites: true })).toEqual(["Bar 10"]);
    expect(names({ score: 7 })).toEqual(["Karaköy Güllüoğlu"]);
    expect(names({ text: "gulluoglu istanbul" })).toEqual(["Karaköy Güllüoğlu"]);
    expect(matches(a, "ISTANBUL")).toBe(true);
    const order = (s: Parameters<typeof sortPlaces>[1]) => sortPlaces(all, s, (p) => p.name.length).map((p) => p.name[p.name.length - 1]);
    expect(order("score")).toEqual(["u", "9", "0"]);
    expect(order("name")).toEqual(["9", "0", "u"]);
    expect(order("date")).toEqual(["9", "u", "0"]);
    expect(order("distance")).toEqual(["9", "0", "u"]);
  });
});

describe("categories and settings", () => {
  it("finds the category of things on the map", () => {
    expect(categoryOfTag("shop", "confectionery")).toBe("cafe");
    expect(categoryOfTag("shop", "clothes")).toBe("shop");
    expect(categoryOfTag("amenity", "restaurant")).toBe("restaurant");
    expect(categoryOfTag("historic", "something")).toBe("sight");
    expect(categoryOfTag("amenity", "bench")).toBe("other");
    expect(categoryOfPoi("attraction", "attraction")).toBe("sight");
  });

  it("still finds a category under a new name, and does without one that was removed", () => {
    const own = { categories: settings.categories.filter((c) => c.id !== "bar").map((c) => (c.id === "cafe" ? { ...c, name: "Kahve" } : c)) };
    expect(categoryById(own, "cafe").name).toBe("Kahve");
    expect(categoryById(own, "bar").name).toBe("Other");
  });

  it("survives broken settings", () => {
    expect(readSettings(null).lists.length).toBe(2);
    expect(readSettings({ lists: [], categories: "x", areas: 3 })).toMatchObject({ areas: [], lists: DEFAULTS().lists });
  });

  it("makes a table for each list", () => {
    const text = tableFile({ lists: [{ name: 'The "best"', color: "#000000", visited: true }] });
    expect(text).toContain(`- "status == \\"The \\\\\\"best\\\\\\"\\""`);
    expect(text).toContain("image: note.image");
  });

  it("writes opening hours for people", () => {
    expect(hourLines("Mo-Sa 07:30-01:00; Su,PH 08:00-01:00")).toEqual(["Mo–Sa 07:30–01:00", "Su, PH 08:00–01:00"]);
  });
});
