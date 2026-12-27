import { type App, Menu, Notice, setIcon, TFile } from "obsidian";
import { format } from "./geo";
import type { Library } from "./library";
import type MyPlaces from "./main";
import type { Place } from "./place";
import { PlaceModal } from "./place-modal";
import { ScoreModal } from "./score-modal";
import { S } from "./strings";
import { colorOf, hourLines, iconButton, scoreBadge, showDate, star, textButton, webAddress } from "./ui";

export const googleLink = (p: { lat: number; lng: number }): string => `https://www.google.com/maps/search/?api=1&query=${p.lat}%2C${p.lng}`;
const osmMapLink = (p: { lat: number; lng: number }): string => `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=18/${p.lat}/${p.lng}`;

export async function openNote(app: App, path: string, tab = false): Promise<void> {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return void new Notice(S.place.noteGone);
  await app.workspace.getLeaf(tab ? "tab" : false).openFile(file);
}

/** Chooses the list of a place. */
export function listMenu(plugin: MyPlaces, place: Place, menu = new Menu()): Menu {
  for (const list of plugin.settings.lists) {
    menu.addItem((i) => {
      i.setTitle(list.name)
        .setIcon("circle")
        .setChecked(list.name.toLowerCase() === place.status.toLowerCase())
        .onClick(() => void plugin.library.setStatus(place.path, list.name));
      (i as unknown as { iconEl?: HTMLElement }).iconEl?.style.setProperty("color", list.color);
      (i as unknown as { iconEl?: HTMLElement }).iconEl?.addClass("mp-menu-dot");
    });
  }
  return menu;
}

export function placeMenu(plugin: MyPlaces, place: Place, { onMap = false } = {}): Menu {
  const { library, app } = plugin;
  const menu = new Menu();
  menu.addItem((i) => i.setTitle(S.place.openNote).setIcon("file-text").onClick(() => void openNote(app, place.path)));
  menu.addItem((i) => i.setTitle(S.place.openTab).setIcon("file-plus").onClick(() => void openNote(app, place.path, true)));
  if (!onMap) menu.addItem((i) => i.setTitle(S.place.showOnMap).setIcon("map").onClick(() => void plugin.showOnMap(place.path)));
  menu.addSeparator();
  menu.addItem((i) => i.setTitle(S.place.score).setIcon("list-checks").onClick(() => new ScoreModal(plugin, place).open()));
  menu.addItem((i) => i.setTitle(S.place.edit).setIcon("pencil").onClick(() => new PlaceModal(plugin, place, { place }).open()));
  menu.addItem((i) => i.setTitle(S.place.visitToday).setIcon("calendar-check").onClick(() => void addVisit(library, place)));
  menu.addItem((i) => i.setTitle(place.favourite ? S.place.unfavourite : S.place.favourite).setIcon("star").onClick(() => void library.setFavourite(place.path, !place.favourite)));
  menu.addSeparator();
  listMenu(plugin, place, menu);
  menu.addSeparator();
  menu.addItem((i) => i.setTitle(S.place.google).setIcon("external-link").onClick(() => void window.open(googleLink(place))));
  menu.addItem((i) => i.setTitle(S.place.osm).setIcon("external-link").onClick(() => void window.open(osmMapLink(place))));
  menu.addItem((i) => i.setTitle(S.map.copyCoordinates).setIcon("copy").onClick(() => void copyCoordinates(place)));
  menu.addSeparator();
  menu.addItem((i) =>
    i.setTitle(S.place.delete).setIcon("trash-2").setWarning(true).onClick(() => {
      const file = app.vault.getFileByPath(place.path);
      if (file) void app.fileManager.promptForDeletion(file);
    })
  );
  return menu;
}

export async function copyCoordinates(at: { lat: number; lng: number }): Promise<void> {
  await navigator.clipboard.writeText(format(at));
  new Notice(S.map.copied);
}

export async function addVisit(library: Library, place: Place): Promise<void> {
  await library.addVisit(place.path);
  new Notice(S.place.visitAdded(place.name));
}

/** The place's list, as a pill in its colour that opens a menu. */
export function listPill(parent: HTMLElement, plugin: MyPlaces, place: Place): HTMLElement {
  const b = parent.createEl("button", { cls: "mp-pill", text: place.status || S.place.list, attr: { type: "button", "aria-label": S.place.list } });
  b.style.setProperty("--mp-color", colorOf(plugin.settings, place.status));
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    listMenu(plugin, place).showAtMouseEvent(e);
  });
  return b;
}

/** Address, opening hours and so on, with only what is known. */
export function facts(parent: HTMLElement, p: Pick<Place, "address" | "city" | "country" | "hours" | "phone" | "website" | "cuisine" | "wheelchair"> & Partial<Pick<Place, "visited">>, short = false): void {
  const el = parent.createDiv("mp-facts");
  const fact = (icon: string, label: string) => {
    const row = el.createDiv({ cls: "mp-fact", attr: { "aria-label": label } });
    dotIcon(row, icon);
    return row.createDiv("mp-fact-text");
  };
  const where = [p.address, p.city, short ? "" : p.country].filter(Boolean).join(", ");
  if (where) fact("map-pin", S.place.address).setText(where);
  if (p.hours) for (const line of hourLines(p.hours).slice(0, short ? 3 : 14)) (el.querySelector<HTMLElement>(".mp-hours") ?? hoursBox(fact("clock", S.place.hours))).createDiv({ text: line });
  if (p.phone) fact("phone", S.place.phone).createEl("a", { text: p.phone, href: `tel:${p.phone.replace(/[^\d+]/g, "")}` });
  if (/^https?:\/\//.test(p.website)) fact("globe", S.place.website).createEl("a", { text: webAddress(p.website), href: p.website, attr: { rel: "noopener", target: "_blank" } });
  if (p.cuisine) fact("chef-hat", S.place.cuisine).setText(p.cuisine);
  if (p.wheelchair && !short) fact("accessibility", S.place.wheelchair).setText(p.wheelchair);
  if (p.visited?.length) {
    const days = p.visited.map(showDate);
    fact("calendar-check", S.form.visited).setText(!short ? days.join(" · ") : days.length === 1 ? S.place.visited(days[0]) : S.place.visits(days.length, days[0]));
  }
  if (!el.hasChildNodes()) el.remove();
}
const hoursBox = (parent: HTMLElement): HTMLElement => parent.createDiv("mp-hours");
const dotIcon = (parent: HTMLElement, icon: string): void => setIcon(parent.createSpan("mp-fact-icon"), icon);

export function picture(parent: HTMLElement, url: string, name: string, first = false): void {
  if (!/^https?:\/\//.test(url)) return;
  const box = createDiv("mp-picture");
  if (first) parent.prepend(box);
  else parent.append(box);
  const img = box.createEl("img", { attr: { src: url, alt: name, loading: "lazy", referrerpolicy: "no-referrer" } });
  img.addEventListener("error", () => box.remove());
}

/** What the bubble on the map shows about a place. */
export function placeCard(plugin: MyPlaces, place: Place, close: () => void): HTMLElement {
  const el = createDiv("mp-card");
  const { settings, library, app } = plugin;
  picture(el, place.image, place.name);
  const head = el.createDiv("mp-card-head");
  const title = head.createDiv("mp-card-title");
  title.createDiv({ cls: "mp-card-name", text: place.name });
  title.createDiv({ cls: "mp-card-sub", text: [place.category, place.city].filter(Boolean).join(" · ") });
  const score = head.createEl("button", { cls: "mp-card-score", attr: { type: "button", "aria-label": S.place.score } });
  if (place.score === null) score.createSpan({ cls: "mp-score-it", text: S.place.scoreIt });
  else scoreBadge(score, place.score, "is-big");
  score.addEventListener("click", () => new ScoreModal(plugin, place).open());
  const state = el.createDiv("mp-card-state");
  listPill(state, plugin, place);
  star(state, place.favourite, place.favourite ? S.place.unfavourite : S.place.favourite, () => void library.setFavourite(place.path, !place.favourite));
  state.createSpan("mp-gap");
  iconButton(state, "ellipsis", S.list.more, (e) => placeMenu(plugin, place, { onMap: true }).showAtMouseEvent(e));
  iconButton(state, "x", S.close, close);
  facts(el, place, true);
  const buttons = el.createDiv("mp-card-buttons");
  textButton(buttons, "file-text", S.place.openNote, () => void openNote(app, place.path), "mod-cta");
  textButton(buttons, "navigation", S.place.directions, () => void window.open(googleLink(place)));
  return el;
}
