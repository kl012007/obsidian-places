import { describe, expect, it } from "vitest";
import { contains, exactness, outside, readArea } from "../src/area";
import { distance, format, formatDistance, parseCoordinates, readCoordinates } from "../src/geo";
import { directLink, isShortLink, parseLink, parsePage, readOsmId } from "../src/links";

const galata = { lat: 41.0256, lng: 28.9741 };

describe("coordinates", () => {
  it.each([
    ["41.0256, 28.9741", galata],
    ["41.0256 28.9741", galata],
    ["(41.0256, 28.9741)", galata],
    ["41,0256; 28,9741", galata],
    ["41.0256°, 28.9741°", galata],
    ["-33.9628, 18.4098", { lat: -33.9628, lng: 18.4098 }],
    ["33.9628° S, 18.4098° E", { lat: -33.9628, lng: 18.4098 }],
    ["N 41.0256 E 28.9741", galata],
  ])("reads %s", (text, at) => expect(parseCoordinates(text)).toEqual(at));

  it("reads degrees, minutes and seconds", () => {
    const at = parseCoordinates(`41°01'32.2"N 28°58'26.8"E`)!;
    expect(at.lat).toBeCloseTo(41.025611, 5);
    expect(at.lng).toBeCloseTo(28.974111, 5);
  });

  it.each(["", "Istanbul", "91, 10", "10, 181", "12", "2025-05-03", "Route 66, 12", "1, 2, 3"])("doesn't take %s for coordinates", (text) => expect(parseCoordinates(text)).toBeNull());

  it("reads what other plugins write", () => {
    expect(readCoordinates([41.0256, 28.9741])).toEqual(galata);
    expect(readCoordinates(["41.0256", "28.9741"])).toEqual(galata);
    expect(readCoordinates(["41.0256, 28.9741"])).toEqual(galata);
    expect(readCoordinates({ lat: 41.0256, lng: 28.9741 })).toEqual(galata);
    expect(readCoordinates([null, null])).toBeNull();
    expect(readCoordinates(["", ""])).toBeNull();
    expect(readCoordinates(41)).toBeNull();
  });

  it("writes them so that they can be read again", () => {
    expect(format({ lat: 41.02560049, lng: -0.1 })).toBe("41.0256, -0.1");
    expect(parseCoordinates(format({ lat: 1e-7, lng: 179.9999999 }))).toEqual({ lat: 0, lng: 180 });
  });

  it("measures distances", () => {
    expect(distance(galata, { lat: 48.8584, lng: 2.2945 }) / 1000).toBeCloseTo(2256, -1.5);
    expect([42, 940, 1234, 56789, 2256000].map(formatDistance)).toEqual(["40 m", "940 m", "1.2 km", "57 km", "2,256 km"]);
  });
});

describe("links", () => {
  it.each([
    // The pin (!3d!4d) counts, not the middle of the view (@).
    ["https://www.google.com/maps/place/Galata+Kulesi/@41.02,28.96,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d41.0256!4d28.9741!16zL20", { at: galata, name: "Galata Kulesi" }],
    ["https://www.google.com.tr/maps/place/Karak%C3%B6y+G%C3%BCll%C3%BCo%C4%9Flu/@41.0256,28.9741,17z", { at: galata, name: "Karaköy Güllüoğlu" }],
    ["https://www.google.com/maps/@41.0256,28.9741,15z", { at: galata, name: "" }],
    ["https://maps.google.com/?q=41.0256,28.9741", { at: galata, name: "" }],
    ["https://www.google.com/maps/search/?api=1&query=41.0256%2C28.9741", { at: galata, name: "" }],
    ["https://maps.google.com/maps?q=Galata+Tower,+Istanbul&ftid=0x1:0x2", { at: null, name: "Galata Tower, Istanbul" }],
    ["https://www.google.com/maps/place/41%C2%B001'32.2%22N+28%C2%B058'26.8%22E/@41.0256,28.9741,17z", { at: { lat: 41.025611, lng: 28.974111 }, name: "" }],
    ["https://www.openstreetmap.org/#map=17/41.0256/28.9741", { at: galata, name: "", osm: undefined }],
    ["https://www.openstreetmap.org/way/23236783#map=18/41.0256/28.9741", { at: galata, name: "", osm: { type: "way", id: 23236783 } }],
    ["https://www.openstreetmap.org/node/4548658690", { at: null, name: "", osm: { type: "node", id: 4548658690 } }],
    ["https://www.openstreetmap.org/?mlat=41.0256&mlon=28.9741#map=5/1/1", { at: galata, name: "", osm: undefined }],
    ["https://maps.apple.com/?ll=41.0256,28.9741&q=Galata%20Tower", { at: galata, name: "Galata Tower" }],
    ["https://maps.apple.com/place?coordinate=41.0256,28.9741&name=Galata", { at: galata, name: "Galata" }],
    ["geo:41.0256,28.9741", { at: galata, name: "" }],
    ["geo:41.0256,28.9741;u=35?z=17", { at: galata, name: "" }],
    ["geo:0,0?q=41.0256,28.9741(Galata+Tower)", { at: galata, name: "Galata Tower" }],
    ["https://waze.com/ul?ll=41.0256,28.9741&navigate=yes", { at: galata, name: "" }],
  ])("reads %s", (url, found) => expect(parseLink(url)).toEqual(found));

  it("ignores other links", () => {
    for (const url of ["https://example.com/@41.0256,28.9741", "https://www.google.com/search?q=galata", "javascript:alert(1)", "not a link"]) expect(parseLink(url)).toBeNull();
    expect(directLink("41.0256, 28.9741")).toEqual({ at: galata, name: "" });
  });

  it("knows short links, and finds the place on the page behind one", () => {
    expect(isShortLink("https://maps.app.goo.gl/AbC123")).toBe(true);
    expect(isShortLink("https://www.google.com/maps/place/x")).toBe(false);
    const page = `<html><a href="https://www.google.com/intl/en/policies">x</a><meta content="https://www.google.com/maps/place/Galata+Kulesi/@41.02,28.96,17z/data\\u003d!3m1!8m2!3d41.0256!4d28.9741?entry\\u003dtts" itemprop="url"></html>`;
    expect(parsePage(page)).toEqual({ at: galata, name: "Galata Kulesi" });
    expect(parsePage(`<a href="https://consent.google.com/m?continue=https://www.google.com/maps/place/Galata/@41.0256,28.9741,17z&amp;gl=DE">`)?.at).toEqual(galata);
    expect(parsePage("<html>nothing</html>")).toBeNull();
  });

  it("reads OpenStreetMap ids", () => {
    expect(readOsmId("https://www.openstreetmap.org/relation/1765893")).toEqual({ type: "relation", id: 1765893 });
    expect(readOsmId("a node in a network")).toBeUndefined();
    expect(readOsmId(undefined)).toBeUndefined();
  });
});

describe("areas", () => {
  const square = (x: number, y: number, r: number) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]];
  const osm = { type: "relation", id: 1 } as const;

  it("knows what is inside, with several parts and a hole", () => {
    const area = readArea(osm, "Two islands", { type: "MultiPolygon", coordinates: [[square(10, 10, 5), square(10, 10, 1)], [square(30, 10, 2)]] })!;
    expect(area.box).toEqual([5, 5, 32, 15]);
    expect(contains(area, { lng: 7, lat: 7 })).toBe(true);
    expect(contains(area, { lng: 10, lat: 10 })).toBe(false);
    expect(contains(area, { lng: 30, lat: 10 })).toBe(true);
    expect(contains(area, { lng: 20, lat: 10 })).toBe(false);
    // The world with both parts cut out, and the hole as a part of its own.
    expect(outside(area).map((p) => p.length)).toEqual([3, 1]);
  });

  it("needs a boundary", () => {
    expect(readArea(osm, "A point", { type: "Point", coordinates: [1, 2] })).toBeNull();
    expect(readArea(osm, "Nothing", undefined)).toBeNull();
  });

  it("asks for less detail in larger areas", () => {
    expect(exactness(0.07)).toBeCloseTo(0.00003, 5);
    expect(exactness(2)).toBe(0.0008);
    expect(exactness(170)).toBe(0.01);
  });
});
