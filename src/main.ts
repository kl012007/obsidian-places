import { normalizePath, Notice, Plugin, TFile } from "obsidian";
import { PlaceBlock } from "./block";
import { addVisit } from "./card";
import { distance } from "./geo";
import { Devices } from "./devices";
import { Library } from "./library";
import type { Place } from "./place";
import { Providers } from "./providers";
import { setVersion } from "./providers/http";
import { ScoreModal } from "./score-modal";
import { PlacesSettingTab } from "./settings";
import { readSettings, type Settings } from "./settings-data";
import { S } from "./strings";
import { tableFile } from "./table-file";
import { MapView, VIEW } from "./view";

/** Settings that change how the map looks. */
const LOOKS: (keyof Settings)[] = ["baseMap", "customUrl", "customAttribution", "globe", "labels", "lists", "categories", "language"];

export default class MyPlaces extends Plugin {
  settings!: Settings;
  library!: Library;
  providers!: Providers;
  devices!: Devices;

  async onload(): Promise<void> {
    this.settings = readSettings(await this.loadData());
    setVersion(this.manifest.version);
    this.providers = new Providers(() => this.settings);
    this.library = this.addChild(new Library(this.app, () => this.settings));

    this.devices = this.addChild(new Devices(this));

    this.registerView(VIEW, (leaf) => new MapView(leaf, this));
    this.registerMarkdownCodeBlockProcessor("place", (source, el, context) => context.addChild(new PlaceBlock(el, source, context, this)));
    this.addSettingTab(new PlacesSettingTab(this.app, this));
    this.addRibbonIcon("map-pinned", S.openMap, () => void this.openMap());

    this.addCommand({ id: "open", name: S.commands.open, callback: () => void this.openMap() });
    this.addCommand({ id: "search", name: S.commands.search, callback: () => void this.openMap().then((v) => v.focusSearch()) });
    this.addCommand({ id: "here", name: S.commands.here, callback: () => void this.openMap().then((v) => v.locate(true)) });
    this.addCommand({
      id: "clipboard",
      name: S.commands.clipboard,
      callback: async () => {
        const text = await navigator.clipboard.readText().catch(() => "");
        await (await this.openMap()).addText(text);
      },
    });
    const forPlace = (id: string, name: string, run: (place: Place) => void) =>
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveFile();
          const place = file && this.library.get(file.path);
          if (place && !checking) run(place);
          return !!place;
        },
      });
    forPlace("show", S.commands.show, (p) => void this.showOnMap(p.path));
    forPlace("score", S.commands.score, (p) => new ScoreModal(this, p).open());
    forPlace("visit", S.commands.visit, (p) => void addVisit(this.library, p));
    forPlace("details", S.commands.details, (p) => void this.fillIn(p));
    this.addCommand({ id: "sync", name: S.sync.command, callback: () => this.devices.syncNow() });
    this.addCommand({ id: "table", name: S.commands.base, callback: () => void this.openTable() });
  }

  async onExternalSettingsChange(): Promise<void> {
    this.settings = readSettings(await this.loadData());
    this.library.readAll();
    this.views().forEach((v) => v.settingsChanged(true));
  }

  async save(change: Partial<Settings>): Promise<void> {
    this.settings = { ...this.settings, ...change };
    await this.saveData(this.settings);
    if ("lists" in change || "categories" in change) {
      this.library.readAll();
      this.devices.setupChanged();
    }
    const looks = LOOKS.some((k) => k in change);
    this.views().forEach((v) => v.settingsChanged(looks));
  }

  private views(): MapView[] {
    return this.app.workspace.getLeavesOfType(VIEW).flatMap((l) => (l.view instanceof MapView ? [l.view] : []));
  }

  async openMap(): Promise<MapView> {
    const { workspace } = this.app;
    const open = workspace.getLeavesOfType(VIEW)[0];
    const leaf = open ?? workspace.getLeaf(workspace.getActiveFile() ? "tab" : false);
    if (!open) await leaf.setViewState({ type: VIEW, active: true });
    await workspace.revealLeaf(leaf);
    return leaf.view as MapView;
  }

  async showOnMap(path: string): Promise<void> {
    await (await this.openMap()).show(path);
  }

  /** Looks up a place again and fills in only what its note doesn't say. */
  private async fillIn(place: Place): Promise<void> {
    const { providers, library } = this;
    try {
      const byName = async () => (await providers.search([place.name, place.city].filter(Boolean).join(", "), { ...place, zoom: 15 })).find((f) => distance(f, place) < 400);
      let found = place.osm ? await providers.lookUp(place.osm) : await byName();
      if (!found) {
        // Only the address then. What else is at that spot is something different.
        const near = await providers.addressAt(place);
        found = near && { name: place.name, lat: place.lat, lng: place.lng, kind: "other", address: near.address, city: near.city, country: near.country };
      }
      if (!found) return void new Notice(S.details.filled(0));
      const draft = await providers.draft({ ...found, name: place.name, lat: place.lat, lng: place.lng, complete: true });
      new Notice(S.details.filled(await library.fill(place.path, draft)));
    } catch (e) {
      new Notice(S.details.failed((e as Error).message));
    }
  }

  private get tablePath(): string {
    return normalizePath(`${this.settings.folder.trim() || "/"}/Places.base`);
  }

  /** Makes the table once, with the first place. After that it belongs to its owner. */
  async makeTable(again = false): Promise<TFile | null> {
    const { vault } = this.app;
    const there = vault.getAbstractFileByPath(this.tablePath);
    if (there instanceof TFile) return there;
    if (this.settings.baseMade && !again) return null;
    const folder = normalizePath(this.settings.folder.trim() || "/");
    if (folder !== "/" && !vault.getFolderByPath(folder)) await vault.createFolder(folder);
    const file = await vault.create(this.tablePath, tableFile(this.settings));
    await this.save({ baseMade: true });
    return file;
  }

  async openTable(): Promise<void> {
    const file = await this.makeTable(true);
    if (file) await this.app.workspace.getLeaf("tab").openFile(file);
  }
}
