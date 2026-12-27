import { type App, Component, debounce, normalizePath, type TAbstractFile, TFile } from "obsidian";
import { distance, format, type LatLng } from "./geo";
import type { OsmId } from "./links";
import { type Draft, fileName, fillMissing, fillTemplate, fold, type Place, type Properties, readDates, readPlace, toProperties } from "./place";
import { keyOf, PREFIX, total, scoreRows, WEIGHTS, writeWeights } from "./score";
import { categoryOf, listOf, type Settings } from "./settings-data";

/** The day where the device is. */
export const today = (): string => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

/** What the total of a place is made of. */
const parts = (p: Place): string => JSON.stringify([p.category.toLowerCase(), p.scores, p.weights]);

/** All places in the vault. The notes are the only place where anything is stored. */
export class Library extends Component {
  private places = new Map<string, Place>();
  private listeners = new Set<() => void>();
  private tell = debounce(() => this.listeners.forEach((l) => l()), 60);
  ready = false;

  constructor(private app: App, private settings: () => Settings) {
    super();
  }

  onload(): void {
    const { metadataCache, vault, workspace } = this.app;
    workspace.onLayoutReady(() => {
      this.readAll();
      this.registerEvent(metadataCache.on("changed", (file) => this.read(file, true)));
      this.registerEvent(metadataCache.on("deleted", (file) => this.forget(file.path)));
      this.registerEvent(vault.on("rename", (file, before) => this.moved(file, before)));
      // The cache may still be filling up when the vault was just opened for the first time.
      this.registerEvent(metadataCache.on("resolved", () => this.ready || this.readAll()));
    });
  }

  /** Calls back whenever a place changed. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  all(): Place[] {
    return [...this.places.values()];
  }

  get(path: string): Place | undefined {
    return this.places.get(path);
  }

  readAll(): void {
    this.places.clear();
    for (const file of this.app.vault.getMarkdownFiles()) this.read(file, false);
    this.ready = true;
    this.tell();
  }

  private read(file: TFile, live: boolean): void {
    const properties = this.app.metadataCache.getFileCache(file)?.frontmatter as Properties | undefined;
    const before = this.places.get(file.path);
    const place = readPlace(file.path, properties, file.stat.ctime, this.settings());
    if (!place && !before) return;
    if (place) this.places.set(file.path, place);
    else this.places.delete(file.path);
    this.tell();
    // Someone changed a score in the properties or in a table. Only a change of the rows counts:
    // two synced devices with different weights would otherwise correct each other forever.
    if (live && before && place && parts(before) !== parts(place)) void this.writeTotal(file, before);
  }

  private forget(path: string): void {
    if (this.places.delete(path)) this.tell();
  }

  private moved(file: TAbstractFile, before: string): void {
    if (!(file instanceof TFile)) return;
    const place = this.places.get(before);
    this.places.delete(before);
    if (file.extension !== "md") return;
    this.read(file, false);
    const old = before.replace(/^.*\//, "").replace(/\.md$/, "");
    // The property "name" is only for what a file name can't hold. A new file name replaces it.
    if (place && place.name !== old && old !== file.basename && !this.renaming.has(file.path)) {
      void this.app.fileManager.processFrontMatter(file, (p: Properties) => {
        delete p.name;
      });
    }
    this.tell();
  }

  private file(path: string): TFile | null {
    return this.app.vault.getFileByPath(path);
  }

  private async writeTotal(file: TFile, before: Place): Promise<void> {
    await this.app.fileManager.processFrontMatter(file, (p: Properties) => this.putTotal(file.path, p, Object.keys(before.scores).length > 0));
  }

  /** Keeps the property "score" the same as the table's total. */
  private putTotal(path: string, p: Properties, had: boolean): boolean {
    const place = readPlace(path, { ...p, score: undefined, coordinates: "0, 0" }, 0, this.settings())!;
    const before = p.score;
    if (place.score !== null) p.score = place.score;
    else if (had) delete p.score;
    return p.score !== before;
  }

  /** Changes the properties of a note. Its text stays as it is. */
  async change(path: string, edit: (p: Properties) => void): Promise<void> {
    const file = this.file(path);
    if (!file) return;
    const had = Object.keys(this.places.get(path)?.scores ?? {}).length > 0;
    await this.app.fileManager.processFrontMatter(file, (p: Properties) => {
      edit(p);
      this.putTotal(path, p, had);
    });
  }

  setScore(path: string, key: string, score: number | null): Promise<void> {
    return this.change(path, (p) => {
      for (const k of Object.keys(p)) if (k.toLowerCase() === PREFIX + key && k !== PREFIX + key) delete p[k];
      if (score === null) delete p[PREFIX + key];
      else p[PREFIX + key] = score;
    });
  }

  /** A weight for only this place, or null for the one of its category. */
  setWeight(path: string, key: string, weight: number | null): Promise<void> {
    return this.change(path, (p) => {
      const weights = { ...this.places.get(path)?.weights };
      if (weight === null) delete weights[key];
      else weights[key] = weight;
      this.putWeights(p, weights);
    });
  }

  /** Leaves a row out for this place, or removes it if only this place has it. */
  dropRow(path: string, key: string, own: boolean): Promise<void> {
    return this.change(path, (p) => {
      delete p[PREFIX + key];
      const weights = { ...this.places.get(path)?.weights };
      if (own) delete weights[key];
      else weights[key] = 0;
      this.putWeights(p, weights);
    });
  }

  resetRows(path: string): Promise<void> {
    const place = this.places.get(path);
    const known = new Set((categoryOf(this.settings(), place?.category ?? "")?.criteria ?? []).map((c) => keyOf(c.name)));
    return this.change(path, (p) => {
      delete p[WEIGHTS];
      for (const k of Object.keys(place?.scores ?? {})) if (!known.has(k)) delete p[PREFIX + k];
    });
  }

  private putWeights(p: Properties, weights: Record<string, number>): void {
    if (Object.keys(weights).length) p[WEIGHTS] = writeWeights(weights);
    else delete p[WEIGHTS];
  }

  setStatus(path: string, status: string): Promise<void> {
    return this.change(path, (p) => void (p.status = status));
  }

  setFavourite(path: string, on: boolean): Promise<void> {
    return this.change(path, (p) => {
      if (on) p.favourite = true;
      else delete p.favourite;
    });
  }

  /** Adds a day, and moves the place to the first list for visited places if it isn't on one. */
  addVisit(path: string, day = today()): Promise<void> {
    const { lists } = this.settings();
    return this.change(path, (p) => {
      p.visited = [...new Set([...readDates(p.visited), day])].sort();
      const now = listOf(this.settings(), String(p.status ?? ""));
      const been = lists.find((l) => l.visited);
      if (!now?.visited && been) p.status = been.name;
    });
  }

  /** The same place, if it is already here: the same thing in OpenStreetMap, or the same name at the same spot. */
  find(at: LatLng, name: string, osm?: OsmId): Place | undefined {
    const wanted = fold(name);
    return this.all().find((p) => (osm && p.osm ? p.osm.type === osm.type && p.osm.id === osm.id : fold(p.name) === wanted && distance(p, at) < 150));
  }

  /** Whether there is a file with this name. Many systems don't tell "Bar" and "bar" apart. */
  private taken(path: string): boolean {
    const wanted = path.toLowerCase();
    return this.app.vault.getFiles().some((f) => f.path.toLowerCase() === wanted);
  }

  /** Makes the note. */
  async add(draft: Draft): Promise<TFile> {
    const { vault, fileManager } = this.app;
    const folder = normalizePath(this.settings().folder.trim() || "/");
    if (folder !== "/" && !vault.getFolderByPath(folder)) await vault.createFolder(folder);
    const base = fileName(draft.name);
    const free = (name: string) => !this.taken(normalizePath(`${folder}/${name}.md`));
    let name = base;
    const city = fileName(draft.city ?? "");
    if (!free(name) && draft.city && !base.includes(city)) name = `${base} (${city})`;
    for (let i = 2; !free(name); i++) name = `${base} ${i}`;
    const file = await vault.create(normalizePath(`${folder}/${name}.md`), fillTemplate(this.settings().template, draft, today()));
    await fileManager.processFrontMatter(file, (p: Properties) => {
      if (name !== draft.name.trim()) p.name = draft.name.trim();
      Object.assign(p, toProperties(draft));
    });
    return file;
  }

  private renaming = new Set<string>();

  /** Writes what someone changed in the form. Only those properties change. */
  async edit(place: Place, draft: Draft): Promise<void> {
    const file = this.file(place.path);
    if (!file) return;
    const before = toProperties(place);
    const after = toProperties(draft);
    await this.change(place.path, (p) => {
      for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (k === "coordinates" ? format(place) === format(draft) : JSON.stringify(before[k]) === JSON.stringify(after[k])) continue;
        if (after[k] === undefined) delete p[k];
        else p[k] = after[k];
      }
    });
    const name = draft.name.trim();
    if (!name || name === place.name) return;
    const base = fileName(name);
    let path = normalizePath(`${file.parent?.path ?? ""}/${base}.md`);
    for (let i = 2; path.toLowerCase() !== file.path.toLowerCase() && this.taken(path); i++) {
      path = normalizePath(`${file.parent?.path ?? ""}/${base} ${i}.md`);
    }
    this.renaming.add(path);
    try {
      if (path !== file.path) await this.app.fileManager.renameFile(file, path);
      await this.app.fileManager.processFrontMatter(file, (p: Properties) => {
        if (file.basename === name) delete p.name;
        else p.name = name;
      });
    } finally {
      this.renaming.delete(path);
    }
  }

  async fill(path: string, draft: Draft): Promise<number> {
    let count = 0;
    await this.change(path, (p) => void (count = fillMissing(p, draft)));
    return count;
  }

  /** A list or category has a new name, so the notes get it too. */
  async rename(property: "status" | "category", from: string, to: string): Promise<number> {
    const places = this.all().filter((p) => p[property].toLowerCase() === from.toLowerCase());
    for (const { path } of places) await this.change(path, (p) => void (p[property] = to));
    return places.length;
  }

  /** After the rows or weights of a category changed. */
  async recalculate(): Promise<number> {
    this.readAll();
    let count = 0;
    for (const place of this.all()) {
      const file = this.file(place.path);
      if (!file || !Object.keys(place.scores).length) continue;
      const stored = this.app.metadataCache.getFileCache(file)?.frontmatter?.score as unknown;
      if (stored === total(scoreRows(categoryOf(this.settings(), place.category)?.criteria ?? [], place.scores, place.weights))) continue;
      await this.change(place.path, () => undefined);
      count++;
    }
    return count;
  }
}
