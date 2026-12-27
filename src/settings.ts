import { type App, debounce, Notice, PluginSettingTab, setIcon, Setting } from "obsidian";
import type MyPlaces from "./main";
import { keyOf } from "./score";
import { type Category, COLORS, defaultCategories, type PlaceList, type Settings } from "./settings-data";
import { S } from "./strings";
import { iconButton } from "./ui";

const T = S.settings;

export class PlacesSettingTab extends PluginSettingTab {
  private unfolded = new Set<number>();
  /** Rows or weights changed, so totals in the notes have to be made again. */
  private rowsChanged = false;
  private waiting: Partial<Settings> = {};
  private flush = debounce(() => {
    const change = this.waiting;
    this.waiting = {};
    if (Object.keys(change).length) void this.plugin.save(change);
  }, 500, true);

  private stopListening = () => {};

  constructor(app: App, private plugin: MyPlaces) {
    super(app, plugin);
  }

  /** For fields that someone is typing in. */
  private later(change: Partial<Settings>): void {
    Object.assign(this.waiting, change);
    this.flush();
  }

  hide(): void {
    this.stopListening();
    this.flush.run();
    if (this.rowsChanged) {
      this.rowsChanged = false;
      void this.plugin.library.recalculate().then((n) => n && new Notice(T.recalculated(n)));
    }
    super.hide();
  }

  display(): void {
    const { containerEl: el, plugin } = this;
    const s = plugin.settings;
    const scroll = el.scrollTop;
    el.empty();
    el.addClass("mp-settings");
    const now = (change: Partial<Settings>, redraw = false) => void plugin.save(change).then(() => redraw && this.display());

    new Setting(el).setName(T.folder).setDesc(T.folderDesc).addText((t) => t.setPlaceholder("Places").setValue(s.folder).onChange((v) => this.later({ folder: v.trim() })));
    new Setting(el).setName(T.template).setDesc(T.templateDesc).setClass("mp-template").addTextArea((t) => {
      t.setValue(s.template).onChange((v) => this.later({ template: v }));
      t.inputEl.rows = 6;
    });
    new Setting(el).setName(T.table).setDesc(T.tableDesc).addButton((b) =>
      b.setButtonText(T.openTable).onClick(async () => {
        await plugin.openTable();
        (this.app as unknown as { setting: { close(): void } }).setting.close();
      })
    );

    new Setting(el).setName(T.lists).setDesc(T.listsDesc).setHeading();
    s.lists.forEach((list, i) => this.listRow(el, list, i));
    new Setting(el).addButton((b) =>
      b.setButtonText(T.addList).onClick(() => {
        const color = COLORS.find((c) => !s.lists.some((l) => l.color === c)) ?? COLORS[0];
        now({ lists: [...s.lists, { name: this.freeName(T.newList, s.lists), color, visited: false }] }, true);
      })
    );

    new Setting(el).setName(T.categories).setDesc(T.categoriesDesc).setHeading();
    s.categories.forEach((c, i) => this.categoryRows(el, c, i));
    new Setting(el).addButton((b) =>
      b.setButtonText(T.addCategory).onClick(() => {
        this.unfolded.add(s.categories.length);
        now({ categories: [...s.categories, { id: "", name: this.freeName(T.newCategory, s.categories), icon: "map-pin", criteria: [{ name: T.overall, weight: 1 }] }] }, true);
      })
    );
    new Setting(el).setName(T.resetCategories).setDesc(T.resetCategoriesDesc).addButton((b) =>
      b.setButtonText(T.reset).onClick(() => {
        this.rowsChanged = true;
        this.unfolded.clear();
        now({ categories: [...defaultCategories(), ...s.categories.filter((c) => !c.id)] }, true);
      })
    );

    new Setting(el).setName(S.sync.title).setDesc(S.sync.about).setHeading();
    const devices = el.createDiv();
    this.deviceRows(devices);
    this.stopListening();
    this.stopListening = plugin.devices.onChange(() => this.deviceRows(devices));

    new Setting(el).setName(T.map).setHeading();
    new Setting(el).setName(T.baseMap).setDesc(T.baseMapDesc).addDropdown((d) => d.addOptions(T.baseMaps).setValue(s.baseMap).onChange((v) => now({ baseMap: v as Settings["baseMap"] }, true)));
    if (s.baseMap === "custom") {
      new Setting(el).setName(T.customUrl).setDesc(T.customUrlDesc).addText((t) => t.setPlaceholder("https://…/{z}/{x}/{y}.png").setValue(s.customUrl).onChange((v) => this.later({ customUrl: v.trim() })));
      new Setting(el).setName(T.customAttribution).setDesc(T.customAttributionDesc).addText((t) => t.setValue(s.customAttribution).onChange((v) => this.later({ customAttribution: v })));
    }
    new Setting(el).setName(T.globe).setDesc(T.globeDesc).addToggle((t) => t.setValue(s.globe).onChange((v) => now({ globe: v })));
    new Setting(el).setName(T.labels).addToggle((t) => t.setValue(s.labels).onChange((v) => now({ labels: v })));

    new Setting(el).setName(T.data).setDesc(T.dataDesc).setHeading();
    new Setting(el).setName(T.search).setDesc(T.searchDesc).addDropdown((d) => d.addOptions(T.searches).setValue(s.search).onChange((v) => now({ search: v as Settings["search"] }, true)));
    new Setting(el).setName(T.details).setDesc(T.detailsDesc).addDropdown((d) => d.addOptions(T.detailses).setValue(s.details).onChange((v) => now({ details: v as Settings["details"] }, true)));
    new Setting(el).setName(T.wikipedia).setDesc(T.wikipediaDesc).addToggle((t) => t.setValue(s.wikipedia).onChange((v) => now({ wikipedia: v })));
    new Setting(el).setName(T.language).setDesc(T.languageDesc).addText((t) => t.setPlaceholder(plugin.providers.language).setValue(s.language).onChange((v) => this.later({ language: v.trim() })));
    const address = (key: "photonUrl" | "nominatimUrl" | "overpassUrl", name: string, usual: string) =>
      new Setting(el).setName(name).setDesc(T.serverDefault).addText((t) => t.setPlaceholder(usual).setValue(s[key]).onChange((v) => this.later({ [key]: v.trim() })));
    if (s.search === "photon") address("photonUrl", T.photonUrl, "https://photon.komoot.io");
    if (s.search !== "off" || s.details !== "off") address("nominatimUrl", T.nominatimUrl, "https://nominatim.openstreetmap.org");
    if (s.details !== "off") address("overpassUrl", T.overpassUrl, "https://overpass-api.de");
    el.scrollTop = scroll;
  }

  private deviceRows(el: HTMLElement): void {
    const { devices } = this.plugin;
    const D = S.sync;
    el.empty();
    const { client } = devices;
    const sync = client?.sync;
    if (!sync) {
      const old = client?.state === "old";
      new Setting(el).setName(old ? D.old : D.missing).setDesc(old ? D.oldHint : D.missingHint);
    } else {
      if (!sync.devices.length) new Setting(el).setName(D.nobody).setDesc(D.nobodyHint).addButton((b) => b.setButtonText(D.connect).onClick(() => client.open()));
      for (const d of sync.devices) {
        const on = !["absent", "old", "newer", "off", "asked"].includes(d.state);
        const row = new Setting(el).setName(d.name).setDesc(d.state === "synced" && d.left ? D.left(d.left) : D.states[d.state]);
        if (on && d.state !== "waiting" && d.state !== "declined") row.addButton((b) => b.setButtonText(D.now).setDisabled(d.state === "syncing").onClick(() => sync.syncNow(d.id)));
        if (!["absent", "old", "newer"].includes(d.state)) row.addToggle((t) => t.setValue(on).onChange((v) => sync.setSync(d.id, v)));
      }
    }
    for (const a of sync?.away ?? []) {
      new Setting(el).setName(a.name).setDesc(D.away(a.last ? new Date(a.last).toLocaleString() : D.never)).addExtraButton((b) => b.setIcon("trash-2").setTooltip(D.forget).onClick(() => sync?.forget(a.key)));
    }
  }

  private freeName(name: string, taken: { name: string }[]): string {
    let free = name;
    for (let i = 2; taken.some((t) => t.name.toLowerCase() === free.toLowerCase()); i++) free = `${name} ${i}`;
    return free;
  }

  /** A name field that changes the notes too, once someone is done typing. */
  private nameField(parent: HTMLElement, value: string, label: string, done: (name: string) => Promise<void>): HTMLInputElement {
    const input = parent.createEl("input", { value, attr: { type: "text", "aria-label": label, maxlength: "40" } });
    input.addEventListener("change", () => {
      const name = input.value.trim();
      if (name && name !== value) void done(name);
      else input.value = value;
    });
    return input;
  }

  private listRow(el: HTMLElement, list: PlaceList, i: number): void {
    const { plugin } = this;
    const change = (part: Partial<PlaceList>) => plugin.save({ lists: plugin.settings.lists.map((l, j) => (i === j ? { ...l, ...part } : l)) });
    const row = el.createDiv("mp-set-row");
    const color = row.createEl("input", { value: list.color, attr: { type: "color", "aria-label": `${T.color}: ${list.name}` } });
    color.addEventListener("change", () => void change({ color: color.value }));
    this.nameField(row, list.name, T.listName, async (name) => {
      if (plugin.settings.lists.some((l, j) => j !== i && l.name.toLowerCase() === name.toLowerCase())) return this.display();
      await change({ name });
      const n = await plugin.library.rename("status", list.name, name);
      if (n) new Notice(T.renamed(n));
      this.display();
    });
    const label = row.createEl("label", "mp-set-check");
    const visited = label.createEl("input", { attr: { type: "checkbox" } });
    visited.checked = list.visited;
    label.createSpan({ text: T.visited });
    visited.addEventListener("change", () => void change({ visited: visited.checked }));
    if (plugin.settings.lists.length > 1) {
      iconButton(row, "trash-2", S.remove, () => {
        const n = plugin.library.all().filter((p) => p.status.toLowerCase() === list.name.toLowerCase()).length;
        if (n) return void new Notice(T.inUse(n));
        void plugin.save({ lists: plugin.settings.lists.filter((_, j) => j !== i) }).then(() => this.display());
      });
    }
  }

  private categoryRows(el: HTMLElement, c: Category, i: number): void {
    const { plugin } = this;
    const change = async (part: Partial<Category>, redraw = false) => {
      await plugin.save({ categories: plugin.settings.categories.map((x, j) => (i === j ? { ...x, ...part } : x)) });
      if (redraw) this.display();
    };
    const box = el.createEl("details", "mp-set-category");
    box.open = this.unfolded.has(i);
    box.addEventListener("toggle", () => (box.open ? this.unfolded.add(i) : this.unfolded.delete(i)));
    const head = box.createEl("summary");
    setIcon(head.createSpan("mp-set-icon"), c.icon);
    head.createSpan({ cls: "mp-set-name", text: c.name });
    head.createSpan({ cls: "mp-set-sub", text: c.criteria.map((r) => (r.weight === 1 ? r.name : `${r.name} ×${r.weight}`)).join(", ") });

    const row = box.createDiv("mp-set-row");
    this.nameField(row, c.name, T.listName, async (name) => {
      if (plugin.settings.categories.some((x, j) => j !== i && x.name.toLowerCase() === name.toLowerCase())) return this.display();
      await change({ name });
      const n = await plugin.library.rename("category", c.name, name);
      if (n) new Notice(T.renamed(n));
      this.display();
    });
    const icon = row.createEl("input", { value: c.icon, attr: { type: "text", "aria-label": T.icon, placeholder: T.icon, title: T.iconHint } });
    icon.addEventListener("change", () => void change({ icon: icon.value.trim().toLowerCase() || "map-pin" }, true));
    if (plugin.settings.categories.length > 1) {
      iconButton(row, "trash-2", S.remove, () => {
        const n = plugin.library.all().filter((p) => p.category.toLowerCase() === c.name.toLowerCase()).length;
        if (n) return void new Notice(T.categoryInUse(n));
        this.unfolded.clear();
        void plugin.save({ categories: plugin.settings.categories.filter((_, j) => j !== i) }).then(() => this.display());
      });
    }
    c.criteria.forEach((r, k) => {
      const line = box.createDiv("mp-set-row is-criterion");
      const put = (part: Partial<typeof r> | null) => {
        this.rowsChanged = true;
        const criteria = part ? c.criteria.map((x, j) => (j === k ? { ...x, ...part } : x)) : c.criteria.filter((_, j) => j !== k);
        return change({ criteria }, true);
      };
      this.nameField(line, r.name, S.scores.criterion, async (name) => {
        if (!keyOf(name) || c.criteria.some((x, j) => j !== k && keyOf(x.name) === keyOf(name))) return this.display();
        await put({ name });
      });
      const weight = line.createEl("input", { value: String(r.weight), attr: { type: "number", min: "0.5", max: "10", step: "0.5", "aria-label": S.scores.weightOf(r.name) } });
      weight.addEventListener("change", () => void put({ weight: Math.min(10, Math.max(0.5, Number(weight.value) || 1)) }));
      if (c.criteria.length > 1) iconButton(line, "x", S.remove, () => void put(null));
    });
    const add = box.createEl("button", { cls: "mp-button is-quiet", text: T.addCriterion });
    add.addEventListener("click", () => {
      void change({ criteria: [...c.criteria, { name: this.freeName(T.newCriterion, c.criteria), weight: 1 }] }, true);
    });
  }
}
