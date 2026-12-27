import { type App, normalizePath, parseYaml, stringifyYaml, TFile } from "obsidian";
import type { Library } from "./library";
import type { Settings } from "./settings-data";
import type { Entry, Store } from "./sync";
import { checkUnit, type Key, keyFor, type NoteUnit, readNote, SETUP, type SetupUnit, sumOf, type Unit, writeNote } from "./units";

/** The notes of all places, for syncing. */
export class NoteStore implements Store {
  /** Notes that didn't change aren't read again. */
  private known = new Map<string, { stamp: string; entry: Entry | null }>();
  /** Written just now, so Obsidian may not have looked at their properties yet. */
  private fresh = new Set<string>();

  constructor(private app: App, private library: Pick<Library, "all">, private settings: () => Settings, private setup: { at(): number; save(unit: SetupUnit): Promise<void> }) {}

  private parse = (path: string, text: string): NoteUnit | null => readNote(path, text, parseYaml);

  async read(): Promise<Map<Key, Entry>> {
    const out = new Map<Key, Entry>();
    const { lists, categories } = this.settings();
    // In the same form that the other device brings it into.
    const setup = checkUnit(SETUP, { lists, categories });
    if (setup) out.set(SETUP, { sum: sumOf(setup), at: this.setup.at(), unit: setup });
    const places = this.library.all().map((p) => p.path);
    for (const path of places) this.fresh.delete(path);
    const paths = [...places, ...this.fresh].sort();
    for (const path of paths) {
      const file = this.app.vault.getFileByPath(path);
      if (!file) continue;
      const stamp = `${file.stat.mtime} ${file.stat.size}`;
      let known = this.known.get(path);
      if (known?.stamp !== stamp) {
        const unit = this.parse(path, await this.app.vault.cachedRead(file));
        known = { stamp, entry: unit && { sum: sumOf(unit), at: file.stat.mtime, unit } };
        this.known.set(path, known);
      }
      const key = keyFor(path);
      if (known.entry && !out.has(key)) out.set(key, known.entry);
    }
    for (const path of this.known.keys()) if (!paths.includes(path)) this.known.delete(path);
    return out;
  }

  private find(key: Key): TFile | null {
    return this.app.vault.getFiles().find((f) => keyFor(f.path) === key) ?? null;
  }
  private async makeFolder(path: string): Promise<void> {
    const folder = path.split("/").slice(0, -1).join("/");
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
  }

  async put(key: Key, unit: Unit, was: string): Promise<void> {
    if (!("path" in unit)) return this.setup.save(unit);
    const { vault, fileManager } = this.app;
    const file = this.find(key);
    const path = normalizePath(unit.path);
    if (!file) {
      if (was) return;
      await this.makeFolder(path);
      await vault.create(path, writeNote(unit, stringifyYaml));
      this.fresh.add(path);
      return;
    }
    // Another note has this name, or someone is writing in it right now.
    let written = false;
    await vault.process(file, (text) => {
      const now = this.parse(file.path, text);
      if (!was || !now || sumOf(now) !== was) return text;
      written = true;
      return writeNote(unit, stringifyYaml, now.props);
    });
    // Only capital letters can differ here.
    if (written && file.path !== path) await fileManager.renameFile(file, path);
  }

  async move(from: Key, to: NoteUnit): Promise<boolean> {
    const file = this.find(from);
    if (!file || this.find(keyFor(to.path))) return false;
    await this.makeFolder(to.path);
    const path = normalizePath(to.path);
    await this.app.fileManager.renameFile(file, path);
    this.fresh.add(path);
    return true;
  }

  async remove(key: Key): Promise<void> {
    const file = this.find(key);
    if (file) await this.app.fileManager.trashFile(file);
  }
}
