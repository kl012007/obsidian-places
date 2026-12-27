import { debounce, ItemView, Menu, Notice, Platform, setIcon, type WorkspaceLeaf } from "obsidian";
import { type Area, areaKey, contains } from "./area";
import { copyCoordinates, facts, openNote, picture, placeCard, placeMenu } from "./card";
import { dragSheet, offsetOf } from "./drag";
import { distance, formatDistance, type LatLng } from "./geo";
import { directLink, type Linked, type OsmId } from "./links";
import type MyPlaces from "./main";
import type { Camera, PlaceMap } from "./map";
import { type Draft, type Filter, isFiltered, NO_FILTER, passes, type Place, type Sort, sortPlaces } from "./place";
import { PlaceModal } from "./place-modal";
import type { Found } from "./providers";
import { SearchBox } from "./search-box";
import type { BaseMap } from "./settings-data";
import { S } from "./strings";
import { dot, iconButton, iconOf, scoreBadge, showDate, textButton } from "./ui";

export const VIEW = "my-places-map";
const REMEMBER = "my-places-view";
/** Rows that are drawn at once. More come while scrolling. */
const PAGE = 80;

/** What this device remembers about the view. */
interface Remembered {
  camera?: Camera;
  sort?: Sort;
  side?: boolean;
  area?: string;
}

/** The map with the list next to it, or below it on a phone. */
export class MapView extends ItemView {
  navigation = true;
  private map: PlaceMap | null = null;
  private mapEl!: HTMLElement;
  private sheet!: HTMLElement;
  private rows!: HTMLElement;
  private count!: HTMLElement;
  private chips!: HTMLElement;
  private search!: SearchBox;
  private docked!: HTMLElement;
  private offline!: HTMLElement;
  private filter: Filter = NO_FILTER();
  private sort: Sort = "score";
  private side = true;
  private area: Area | null = null;
  private shown: Place[] = [];
  private drawn = 0;
  private chosen: string | null = null;
  /** What the card was made from. */
  private cardOf = "";
  private me: LatLng | null = null;
  private narrow = false;
  private opening: Promise<void> = Promise.resolve();

  constructor(leaf: WorkspaceLeaf, private plugin: MyPlaces) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW;
  }
  getDisplayText(): string {
    return S.name;
  }
  getIcon(): string {
    return "map-pinned";
  }

  async onOpen(): Promise<void> {
    const { contentEl: el, plugin } = this;
    const saved = (this.app.loadLocalStorage(REMEMBER) ?? {}) as Remembered;
    this.sort = saved.sort ?? "score";
    this.side = saved.side ?? true;
    this.area = plugin.settings.areas.find((a) => areaKey(a.osm) === saved.area) ?? null;
    el.empty();
    el.addClass("my-places");
    const stage = el.createDiv("mp-stage");
    this.mapEl = stage.createDiv("mp-map");
    this.buildTop(stage);
    this.buildButtons(stage);
    this.docked = stage.createDiv("mp-docked");
    this.offline = stage.createEl("button", { cls: "mp-offline", attr: { type: "button" } });
    setIcon(this.offline.createSpan(), "wifi-off");
    this.offline.createSpan({ text: S.map.offline });
    this.offline.hide();
    this.offline.addEventListener("click", () => void this.map?.restyle());
    this.buildSide(el);

    const size = new ResizeObserver(() => this.fit());
    size.observe(el);
    this.register(() => size.disconnect());
    this.register(plugin.library.onChange(() => this.refresh()));
    this.registerEvent(this.app.workspace.on("css-change", debounce(() => void this.map?.restyle(), 150)));
    this.registerDomEvent(window, "online", () => void this.map?.restyle());
    this.fit();
    this.refresh();
    this.opening = this.startMap(saved.camera ?? null);
    await this.opening;
  }

  async onClose(): Promise<void> {
    this.map?.destroy();
    this.map = null;
  }

  private remember = debounce(() => {
    // Without a map, where it was last stays as it is.
    const camera = this.map?.camera ?? ((this.app.loadLocalStorage(REMEMBER) ?? {}) as Remembered).camera;
    this.app.saveLocalStorage(REMEMBER, { camera, sort: this.sort, side: this.side, area: this.area ? areaKey(this.area.osm) : undefined } satisfies Remembered);
  }, 400);

  private async startMap(camera: Camera | null): Promise<void> {
    const { plugin } = this;
    const { settings, providers } = plugin;
    // The map's code only runs once someone opens the map, so it doesn't slow down Obsidian's start.
    const module = await import("./map");
    if (!this.mapEl.isConnected) return;
    if (!module.hasWebGL()) return this.noMap(S.map.noWebGL, S.map.noWebGLHint);
    try {
      this.map = new module.PlaceMap(this.mapEl, settings, providers.language, camera, {
        place: (path) => this.choose(path, false),
        poi: (found) => this.showFound(found),
        group: (paths, event) => {
          const menu = new Menu();
          for (const p of paths.flatMap((path) => plugin.library.get(path) ?? [])) menu.addItem((i) => i.setTitle(p.name).setIcon(iconOf(settings, p.category)).onClick(() => this.choose(p.path, false)));
          menu.showAtMouseEvent(event);
        },
        empty: () => this.unchoose(),
        menu: (at, event, near) => this.mapMenu(at, event, near),
        moved: () => {
          this.remember();
          if (this.sort === "distance" && !this.me) this.refresh();
        },
        offline: (offline) => this.offline.toggle(offline),
      });
    } catch (e) {
      return this.noMap(S.map.failed, (e as Error).message);
    }
    this.map.setArea(this.area);
    this.refresh();
  }

  private noMap(title: string, why: string): void {
    this.mapEl.empty();
    this.contentEl.addClass("has-no-map");
    const el = this.mapEl.createDiv("mp-no-map");
    setIcon(el.createSpan(), "map-pin-off");
    el.createEl("strong", { text: title });
    el.createEl("p", { text: why });
  }

  /** For tests in the real app. */
  get placeMap(): PlaceMap | null {
    return this.map;
  }

  get camera(): Camera | null {
    return this.map?.camera ?? null;
  }

  /** After the settings changed. The map is only drawn again if it looks different. */
  settingsChanged(mapToo: boolean): void {
    if (mapToo) void this.map?.restyle(this.plugin.settings, this.plugin.providers.language);
    this.refresh();
  }

  private fit(): void {
    const { width, height } = this.contentEl.getBoundingClientRect();
    if (!width || !height) return;
    const narrow = width < 640;
    if (narrow !== this.narrow) {
      this.narrow = narrow;
      this.contentEl.toggleClass("is-narrow", narrow);
      this.showSide();
      this.showCard();
    }
    this.map?.resize();
  }

  // ---- The search box, the chips and the buttons ----

  private buildTop(stage: HTMLElement): void {
    const top = stage.createDiv("mp-top");
    this.search = this.addChild(
      new SearchBox(top, this.plugin, {
        near: () => this.camera,
        own: (place) => this.goToOwn(place),
        found: (found) => this.goToFound(found),
        linked: (linked) => void this.addLinked(linked),
      })
    );
    this.chips = top.createDiv("mp-chips");
  }

  private buildButtons(stage: HTMLElement): void {
    const el = stage.createDiv("mp-map-buttons");
    iconButton(el, "layers", S.map.layers, (e) => this.layerMenu().showAtMouseEvent(e));
    iconButton(el, "locate", S.map.locate, () => void this.locate(false));
    if (!Platform.isMobile) {
      iconButton(el, "plus", S.map.zoomIn, () => this.map?.zoomBy(1));
      iconButton(el, "minus", S.map.zoomOut, () => this.map?.zoomBy(-1));
    }
    iconButton(el, "list", S.map.list, () => this.toggleSide(), "mp-toggle-side");
  }

  private layerMenu(): Menu {
    const { settings } = this.plugin;
    const menu = new Menu();
    for (const id of ["streets", "osm", "outline", "custom"] as BaseMap[]) {
      if (id === "custom" && !settings.customUrl.trim()) continue;
      menu.addItem((i) => i.setTitle(S.settings.baseMaps[id]).setChecked(settings.baseMap === id).onClick(() => void this.plugin.save({ baseMap: id })));
    }
    menu.addSeparator();
    menu.addItem((i) => i.setTitle(S.map.globe).setIcon("globe").setChecked(settings.globe).onClick(() => void this.plugin.save({ globe: !settings.globe })));
    menu.addSeparator();
    if (settings.areas.length) menu.addItem((i) => i.setTitle(S.area.whole).setIcon("earth").setChecked(!this.area).onClick(() => this.setArea(null)));
    for (const a of settings.areas) menu.addItem((i) => i.setTitle(S.area.only(a.name)).setIcon("scan").setChecked(this.area === a).onClick(() => this.setArea(a)));
    if (!settings.areas.length) menu.addItem((i) => i.setTitle(S.area.hint).setIcon("scan").setDisabled(true));
    return menu;
  }

  private drawChips(): void {
    const { chips, filter: f, plugin } = this;
    const { lists, categories } = plugin.settings;
    const places = plugin.library.all();
    const scroll = chips.scrollLeft;
    chips.empty();
    const chip = (text: string, on: boolean, click: (e: MouseEvent) => void, color = "", n?: number) => {
      const b = chips.createEl("button", { cls: "mp-chip", attr: { type: "button", "aria-pressed": String(on) } });
      if (color) b.style.setProperty("--mp-color", color);
      b.toggleClass("has-dot", !!color);
      b.toggleClass("is-on", on);
      b.createSpan({ text });
      if (n !== undefined) b.createSpan({ cls: "mp-chip-count", text: String(n) });
      b.addEventListener("click", click);
      return b;
    };
    if (this.area) {
      const b = chip(S.area.only(this.area.name), true, () => this.setArea(null));
      b.addClass("is-area");
      b.setAttribute("aria-label", S.area.leave(this.area.name));
      setIcon(b.createSpan("mp-chip-icon"), "x");
    }
    for (const l of lists) {
      const n = places.filter((p) => p.status.toLowerCase() === l.name.toLowerCase() && this.inArea(p)).length;
      const on = f.lists.includes(l.name);
      chip(l.name, on, () => this.setFilter({ lists: on ? f.lists.filter((x) => x !== l.name) : [...f.lists, l.name] }), l.color, n);
    }
    chip(S.list.favourites, f.favourites, () => this.setFilter({ favourites: !f.favourites }), "#f5b301").addClass("is-star");
    const choice = (text: string, on: boolean, fill: (menu: Menu) => void) => {
      const b = chip(text, on, (e) => {
        const menu = new Menu();
        fill(menu);
        menu.showAtMouseEvent(e);
      });
      setIcon(b.createSpan("mp-chip-icon"), "chevron-down");
    };
    choice(f.category || S.list.category, !!f.category, (menu) => {
      menu.addItem((i) => i.setTitle(S.list.allCategories).setChecked(!f.category).onClick(() => this.setFilter({ category: "" })));
      for (const c of categories) menu.addItem((i) => i.setTitle(c.name).setIcon(c.icon).setChecked(f.category === c.name).onClick(() => this.setFilter({ category: c.name })));
    });
    choice(f.score ? S.list.atLeast(f.score) : S.list.score, !!f.score, (menu) => {
      menu.addItem((i) => i.setTitle(S.list.anyScore).setChecked(!f.score).onClick(() => this.setFilter({ score: 0 })));
      for (const n of [9, 8, 7, 6, 5]) menu.addItem((i) => i.setTitle(S.list.atLeast(n)).setChecked(f.score === n).onClick(() => this.setFilter({ score: n })));
    });
    chips.scrollLeft = scroll;
  }

  private setFilter(change: Partial<Filter>): void {
    this.filter = { ...this.filter, ...change };
    this.refresh();
  }

  focusSearch(text = ""): void {
    this.search.focus(text);
  }

  // ---- One area by itself ----

  private inArea = (at: LatLng): boolean => !this.area || contains(this.area, at);

  /** Shows only this area, with the rest left blank, or the whole map again. */
  setArea(area: Area | null): void {
    this.area = area;
    this.unchoose();
    this.map?.setArea(area);
    if (area) this.map?.fitArea(area, this.narrow ? { top: 120, bottom: 110, left: 24, right: 24 } : { top: 130, bottom: 50, left: 50, right: 70 });
    this.refresh();
    this.remember();
  }

  /** Gets the boundary the first time. After that it is there without a connection too. */
  async showArea(osm: OsmId, name: string, size?: number): Promise<void> {
    await this.opening;
    const known = this.plugin.settings.areas.find((a) => areaKey(a.osm) === areaKey(osm));
    if (known) return this.setArea(known);
    const waiting = new Notice(S.area.loading(name), 0);
    try {
      const area = await this.plugin.providers.boundary(osm, name, size);
      if (!area) return void new Notice(S.area.none(name));
      await this.plugin.save({ areas: [area, ...this.plugin.settings.areas].slice(0, 20) });
      this.setArea(area);
    } catch (e) {
      new Notice(S.area.failed(name, (e as Error).message));
    } finally {
      waiting.hide();
    }
  }

  /** Leaves the area if something outside of it was asked for. */
  private makeRoom(at: LatLng): void {
    if (this.inArea(at)) return;
    this.area = null;
    this.map?.setArea(null);
    this.refresh();
    this.remember();
  }

  // ---- What is chosen ----

  /** Chooses a place, and goes there if it was chosen from a list. */
  choose(path: string, go: boolean): void {
    const place = this.plugin.library.get(path);
    if (!place) return;
    this.chosen = path;
    this.map?.setDraft(null);
    this.draw();
    this.showCard();
    if (go) this.map?.goTo(place, undefined, this.narrow ? { bottom: 220 } : { top: 180 });
  }

  /** Shows a place that was asked for somewhere else, also right after the map was opened. */
  async show(path: string): Promise<void> {
    await this.opening;
    if (this.narrow) {
      this.side = false;
      this.showSide();
    }
    const place = this.plugin.library.get(path);
    if (place) this.goToOwn(place);
  }

  private unchoose(): void {
    const had = this.chosen;
    this.chosen = null;
    this.docked.empty();
    this.contentEl.removeClass("has-card");
    this.map?.closePopup();
    this.map?.setDraft(null);
    if (had) this.draw();
  }

  private showCard(): void {
    const place = this.chosen ? this.plugin.library.get(this.chosen) : undefined;
    if (!place) return;
    this.cardOf = JSON.stringify(place);
    this.bubble(place, placeCard(this.plugin, place, () => this.unchoose()));
  }

  /** Next to the place on wide screens, along the bottom on narrow ones. */
  private bubble(at: LatLng, content: HTMLElement): void {
    const docked = this.narrow || !this.map;
    this.docked.empty();
    this.map?.closePopup();
    this.contentEl.toggleClass("has-card", docked);
    if (docked) this.docked.append(content);
    else this.map!.showPopup(at, content, () => this.unchoose());
  }

  private goToOwn(place: Place): void {
    this.makeRoom(place);
    if (!passes(place, this.filter)) {
      this.filter = NO_FILTER();
      this.refresh();
    }
    this.choose(place.path, true);
  }

  private goToFound(f: Found): void {
    this.makeRoom(f);
    this.map?.goTo(f, f.kind === "city" ? 12 : 17.5, this.narrow ? { bottom: 220 } : { top: 180 });
    this.showFound(f);
  }

  /** A place from a search or the background map, which can be saved. */
  private showFound(f: Found): void {
    const { plugin } = this;
    const own = plugin.library.find(f, f.name, f.osm);
    if (own) return this.choose(own.path, false);
    this.unchoose();
    this.map?.setDraft(f);
    const el = createDiv("mp-card");
    const head = el.createDiv("mp-card-head");
    const title = head.createDiv("mp-card-title");
    title.createDiv({ cls: "mp-card-name", text: f.name });
    title.createDiv({ cls: "mp-card-sub", text: [plugin.providers.categoryName(f), f.city === f.name ? f.country : f.city].filter(Boolean).join(" · ") });
    iconButton(head, "x", S.close, () => this.unchoose());
    const body = el.createDiv("mp-card-body");
    const loading = body.createDiv({ cls: "mp-loading", text: S.map.loading });
    const coming = plugin.providers.draft(f);
    void coming.then((d) => {
      loading.remove();
      const known = { address: "", city: "", country: "", hours: "", phone: "", website: "", cuisine: "", wheelchair: "" };
      for (const k of Object.keys(known) as (keyof typeof known)[]) known[k] = d[k] ?? "";
      facts(body, known, true);
      if (d.description) body.createDiv({ cls: "mp-description", text: d.description });
      if (!body.hasChildNodes()) body.createDiv({ cls: "mp-loading", text: S.map.noDetails });
      if (d.image) picture(el, d.image, d.name, true);
    });
    const buttons = el.createDiv("mp-card-buttons");
    textButton(buttons, "map-pin-plus", S.map.addThis, () => this.add({ name: f.name, lat: f.lat, lng: f.lng, category: plugin.providers.categoryName(f), osm: f.osm }, { coming }), "mod-cta");
    if (f.kind === "city" && f.osm) textButton(buttons, "scan", S.area.show, () => void this.showArea(f.osm!, f.name, f.size));
    this.bubble(f, el);
  }

  // ---- Adding ----

  private mapMenu(at: LatLng, event: MouseEvent | Touch, near: Found[]): void {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle(S.map.addHere).setIcon("map-pin-plus").onClick(() => this.addAt(at, near)));
    for (const f of near.slice(0, 3)) menu.addItem((i) => i.setTitle(f.name).setIcon(iconOf(this.plugin.settings, this.plugin.providers.categoryName(f))).onClick(() => this.showFound(f)));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle(`${S.map.copyCoordinates} (${at.lat.toFixed(4)}, ${at.lng.toFixed(4)})`).setIcon("copy").onClick(() => void copyCoordinates(at)));
    menu.showAtPosition({ x: event.clientX, y: event.clientY });
  }

  /** The form for a spot on the map, with its address and what is there. */
  addAt(at: LatLng, near: Found[] = []): void {
    this.unchoose();
    this.add({ name: "", ...at }, { coming: this.around(at), near: near.length ? near : this.near(at) });
  }

  /** Shops and sights around a spot. The map knows them already, if it is the usual one. */
  private async near(at: LatLng): Promise<Found[]> {
    return (await this.map?.around(at)) ?? this.plugin.providers.nearby(at);
  }

  /** The address of a spot, for a place that the map doesn't know. */
  private async around(at: LatLng, name = ""): Promise<Draft | null> {
    const found = await this.plugin.providers.addressAt(at);
    return found && { name, ...at, address: found.address || found.name, city: found.city, country: found.country };
  }

  /** Adds what a link or coordinates point to. */
  async addLinked(linked: Linked): Promise<void> {
    await this.opening;
    const { providers } = this.plugin;
    if (linked.osm || linked.name) {
      const found = await providers.locate(linked).catch(() => null);
      if (found) return this.goToFound(found);
    }
    if (!linked.at) return void new Notice(S.map.linkFailed);
    this.makeRoom(linked.at);
    this.map?.goTo(linked.at, 17.5);
    this.add({ name: linked.name, ...linked.at, osm: linked.osm }, { coming: this.around(linked.at, linked.name), near: linked.name ? [] : this.near(linked.at) });
  }

  /** From the clipboard. */
  async addText(text: string): Promise<void> {
    const linked = directLink(text);
    if (linked) await this.addLinked(linked);
    else this.focusSearch(text.trim().slice(0, 200));
  }

  private add(draft: Draft, options: { coming?: Promise<Draft | null>; near?: Found[] | Promise<Found[]> }): void {
    this.map?.setDraft(draft);
    let added = "";
    new PlaceModal(this.plugin, draft, {
      ...options,
      onAdded: (path) => (added = path),
      onClosed: () => {
        this.map?.setDraft(null);
        // Obsidian reads the new note a moment later.
        const look = (left: number) => {
          const place = added ? this.plugin.library.get(added) : undefined;
          if (place) this.goToOwn(place);
          else if (added && left) window.setTimeout(() => look(left - 1), 100);
        };
        window.setTimeout(() => look(30), 0);
      },
    }).open();
  }

  /** Finds out where the device is, and opens the form for that spot if asked to. */
  async locate(add: boolean): Promise<void> {
    await this.opening;
    try {
      const { coords } = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 })
      );
      this.me = { lat: coords.latitude, lng: coords.longitude };
    } catch (e) {
      new Notice((e as GeolocationPositionError).code === 1 ? S.map.locationDenied : S.map.locationFailed);
      return;
    }
    this.makeRoom(this.me);
    this.map?.setMe(this.me);
    this.map?.goTo(this.me, 17);
    this.refresh();
    if (add) this.addAt(this.me);
  }

  // ---- The list ----

  private buildSide(el: HTMLElement): void {
    this.sheet = el.createDiv("mp-side");
    const handle = this.sheet.createDiv("mp-handle");
    const head = this.sheet.createDiv("mp-side-head");
    dragSheet(this.sheet, [handle, head], {
      active: () => this.narrow,
      // The styles know where it goes: it leaves its head visible, or nothing while there is a card.
      down: () => {
        this.contentEl.removeClass("is-side-open");
        const down = offsetOf(this.sheet);
        this.contentEl.toggleClass("is-side-open", this.side);
        return down;
      },
      done: (open) => this.openSide(open),
    });
    handle.addEventListener("click", () => this.toggleSide());
    this.count = head.createDiv({ cls: "mp-count", attr: { "aria-live": "polite" } });
    this.count.addEventListener("click", () => this.narrow && this.toggleSide());
    const sort = head.createEl("select", { cls: "dropdown mp-sort", attr: { "aria-label": S.list.sort } });
    for (const [value, text] of Object.entries(S.list.sorts)) sort.createEl("option", { value, text });
    sort.value = this.sort;
    sort.addEventListener("change", () => {
      this.sort = sort.value as Sort;
      this.refresh();
      this.remember();
    });
    const find = this.sheet.createDiv("mp-filter");
    setIcon(find.createSpan(), "list-filter");
    const input = find.createEl("input", { attr: { type: "text", placeholder: S.list.filter, "aria-label": S.list.filter, spellcheck: "false" } });
    input.addEventListener("input", debounce(() => this.setFilter({ text: input.value }), 120, true));
    this.rows = this.sheet.createDiv("mp-rows");
    this.rows.addEventListener("scroll", () => {
      if (this.rows.scrollTop + this.rows.clientHeight > this.rows.scrollHeight - 600) this.drawRows();
    });
    this.showSide();
  }

  private toggleSide(): void {
    this.openSide(!this.side);
  }

  private openSide(open: boolean): void {
    this.side = open;
    this.showSide();
    this.remember();
  }

  private showSide(): void {
    this.contentEl.toggleClass("is-side-open", this.side);
    this.contentEl.querySelector(".mp-toggle-side")?.setAttribute("aria-pressed", String(this.side));
  }

  /** Reads the places again and draws everything that depends on them. */
  private refresh(): void {
    const { library } = this.plugin;
    if (!library.ready) return;
    const from = this.me ?? this.camera ?? { lat: 0, lng: 0 };
    this.shown = sortPlaces(library.all().filter((p) => passes(p, this.filter) && this.inArea(p)), this.sort, (p) => distance(p, from));
    if (this.chosen && !library.get(this.chosen)) this.unchoose();
    const field = this.sheet.querySelector<HTMLInputElement>(".mp-filter input");
    if (field && field !== document.activeElement) field.value = this.filter.text;
    this.drawChips();
    this.draw();
    // Somebody could be using the card, so it is only made again when its place changed.
    if (this.chosen && JSON.stringify(library.get(this.chosen)) !== this.cardOf) this.showCard();
  }

  private draw(): void {
    const { library } = this.plugin;
    this.map?.setPlaces(this.shown, (this.chosen && library.get(this.chosen)) || null);
    const all = library.all().length;
    this.count.setText(this.shown.length === all ? S.list.count(all) : S.list.countOf(this.shown.length, all));
    const top = this.rows.scrollTop;
    const drawn = Math.max(PAGE, this.drawn);
    this.rows.empty();
    this.drawn = 0;
    if (!this.shown.length) {
      const el = this.rows.createDiv("mp-empty");
      setIcon(el.createSpan(), all ? "search-x" : "map-pinned");
      el.createEl("strong", { text: !all ? S.list.empty : this.area && !isFiltered(this.filter) ? S.list.noneIn(this.area.name) : S.list.noneMatch });
      if (!all) el.createEl("p", { text: S.list.emptyHint });
      if (isFiltered(this.filter)) textButton(el, "", S.list.reset, () => this.setFilter(NO_FILTER()));
      return;
    }
    this.drawRows(drawn);
    this.rows.scrollTop = top;
  }

  private drawRows(n = PAGE): void {
    const { settings } = this.plugin;
    const from = this.me ?? this.camera;
    for (const p of this.shown.slice(this.drawn, this.drawn + n)) {
      const row = this.rows.createDiv({ cls: "mp-row", attr: { role: "button", tabindex: "0" } });
      row.toggleClass("is-chosen", p.path === this.chosen);
      dot(row, settings, p);
      const text = row.createDiv("mp-row-text");
      const name = text.createDiv("mp-row-name");
      name.createSpan({ text: p.name });
      if (p.favourite) setIcon(name.createSpan({ cls: "mp-row-star", attr: { "aria-label": S.place.favourite } }), "star");
      const extra = this.sort === "date" && p.visited[0] ? showDate(p.visited[0]) : this.sort === "distance" && from ? formatDistance(distance(p, from)) : "";
      text.createDiv({ cls: "mp-row-sub", text: [extra, p.category, p.city].filter(Boolean).join(" · ") });
      scoreBadge(row, p.score);
      const go = () => {
        if (this.narrow) this.toggleSide();
        this.choose(p.path, true);
      };
      row.addEventListener("click", go);
      row.addEventListener("dblclick", () => void openNote(this.app, p.path));
      row.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        go();
      });
      row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        placeMenu(this.plugin, p).showAtMouseEvent(e);
      });
    }
    this.drawn = Math.min(this.shown.length, this.drawn + n);
  }
}
