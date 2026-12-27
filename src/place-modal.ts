import { Modal, Notice, setIcon } from "obsidian";
import { format, parseCoordinates } from "./geo";
import { today } from "./library";
import type MyPlaces from "./main";
import { type Draft, type Place, readDates } from "./place";
import type { Found } from "./providers";
import { categoryById, listOf } from "./settings-data";
import { S } from "./strings";
import { colorOf, dot, iconOf, star, textButton } from "./ui";
import { openNote } from "./card";

export interface PlaceModalOptions {
  /** The place to change, instead of adding one. */
  place?: Place;
  /** Details that are still being looked up. */
  coming?: Promise<Draft | null>;
  /** Things that are at the same spot. */
  near?: Found[] | Promise<Found[]>;
  onAdded?: (path: string) => void;
  onClosed?: () => void;
}

type TextField = "name" | "address" | "city" | "country" | "website" | "phone" | "hours" | "tags" | "visited" | "coordinates";

/** The form for adding and changing a place. */
export class PlaceModal extends Modal {
  private draft: Draft;
  private inputs = new Map<TextField, HTMLInputElement>();
  /** Fields that someone changed by hand, so that details that arrive later leave them alone. */
  private touched = new Set<string>();
  private lists!: HTMLElement;
  private categories!: HTMLSelectElement;
  private icon!: HTMLElement;
  private busy!: HTMLElement;
  private duplicate!: HTMLElement;
  private error!: HTMLElement;
  private turn = 0;

  constructor(private plugin: MyPlaces, draft: Draft, private options: PlaceModalOptions = {}) {
    super(plugin.app);
    this.draft = { ...draft };
    if (!options.place) {
      this.draft.status ??= (plugin.settings.lists.find((l) => !l.visited) ?? plugin.settings.lists[0])?.name;
      this.draft.category ??= categoryById(plugin.settings, "other").name;
    }
  }

  onOpen(): void {
    const { place, coming, near } = this.options;
    const { settings } = this.plugin;
    this.modalEl.addClass("mp-modal", "mp-place-modal");
    this.setTitle(place ? S.form.edit : S.form.add);
    const form = this.contentEl.createEl("form", "mp-form");

    this.busy = form.createDiv("mp-busy");
    setIcon(this.busy.createSpan(), "loader-circle");
    this.busy.createSpan({ text: S.form.looking });
    this.busy.toggle(false);

    if (near) void Promise.resolve(near).then((found) => this.suggest(form, found)).catch(() => undefined);

    const top = form.createDiv("mp-form-top");
    this.icon = top.createDiv();
    this.field(top, "name", S.form.name);
    star(top, !!this.draft.favourite, S.place.favourite, () => {
      this.draft.favourite = !this.draft.favourite;
      const b = top.querySelector(".mp-star");
      b?.toggleClass("is-on", this.draft.favourite);
      b?.setAttribute("aria-pressed", String(this.draft.favourite));
    });
    this.duplicate = form.createDiv("mp-duplicate");

    const list = form.createDiv("mp-field");
    list.createDiv({ cls: "mp-label", text: S.form.list });
    this.lists = list.createDiv({ cls: "mp-choices", attr: { role: "group", "aria-label": S.form.list } });

    const row = form.createDiv("mp-field-row");
    const category = row.createEl("label", "mp-field");
    category.createDiv({ cls: "mp-label", text: S.form.category });
    this.categories = category.createEl("select", "dropdown");
    for (const c of settings.categories) this.categories.createEl("option", { text: c.name, value: c.name });
    if (this.draft.category && !settings.categories.some((c) => c.name === this.draft.category)) this.categories.createEl("option", { text: this.draft.category, value: this.draft.category });
    this.categories.addEventListener("change", () => {
      this.touched.add("category");
      this.draft.category = this.categories.value;
      this.show();
    });
    this.field(row, "visited", S.form.visited, S.form.visitedHint);

    const more = form.createEl("details", "mp-more");
    more.createEl("summary", { text: S.form.more });
    more.open = !!place;
    this.field(more, "coordinates", S.form.coordinates, S.form.coordinatesHint);
    this.field(more, "address", S.form.address);
    const where = more.createDiv("mp-field-row");
    this.field(where, "city", S.form.city);
    this.field(where, "country", S.form.country);
    const contact = more.createDiv("mp-field-row");
    this.field(contact, "website", S.form.website);
    this.field(contact, "phone", S.form.phone);
    this.field(more, "hours", S.form.hours);
    this.field(more, "tags", S.form.tags, S.form.tagsHint);

    this.error = form.createDiv({ cls: "mp-error", attr: { role: "alert" } });
    const buttons = form.createDiv("mp-form-buttons");
    textButton(buttons, "", S.cancel, () => this.close(), "is-quiet");
    if (!place) textButton(buttons, "", S.form.saveOpen, () => void this.save(true));
    const save = buttons.createEl("button", { cls: "mp-button mod-cta", text: place ? S.save : S.add, attr: { type: "submit" } });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      save.disabled = true;
      void this.save(false).finally(() => (save.disabled = false));
    });
    this.show();
    if (coming) void this.wait(coming);
    window.setTimeout(() => {
      const name = this.inputs.get("name");
      if (name && !name.value) name.focus();
    }, 50);
  }

  onClose(): void {
    this.turn++;
    this.contentEl.empty();
    this.options.onClosed?.();
  }

  private field(parent: HTMLElement, key: TextField, label: string, hint = ""): void {
    const el = parent.createEl("label", `mp-field mp-field-${key}`);
    el.createDiv({ cls: "mp-label", text: label });
    const input = el.createEl("input", { attr: { type: key === "website" ? "url" : key === "phone" ? "tel" : "text", placeholder: hint, spellcheck: "false" } });
    // Dates and links are checked on saving, and a missing https:// is added.
    if (key === "website") input.type = "text";
    input.addEventListener("input", () => {
      this.touched.add(key);
      this.error.setText("");
      if (key === "name") this.checkDuplicate(input.value);
    });
    this.inputs.set(key, input);
    if (key === "visited" && !this.options.place) {
      const now = el.createEl("button", { cls: "mp-today", text: S.form.today, attr: { type: "button" } });
      now.addEventListener("click", (e) => {
        e.preventDefault();
        input.value = [...new Set([...readDates(input.value), today()])].sort().join(", ");
        this.touched.add("visited");
      });
    }
  }

  /** Puts the draft into the fields that nobody has touched. */
  private show(): void {
    const { draft, plugin } = this;
    const values: Record<TextField, string> = {
      name: draft.name,
      address: draft.address ?? "",
      city: draft.city ?? "",
      country: draft.country ?? "",
      website: draft.website ?? "",
      phone: draft.phone ?? "",
      hours: draft.hours ?? "",
      tags: draft.tags?.join(", ") ?? "",
      visited: [...(draft.visited ?? [])].sort().join(", "),
      coordinates: format(draft),
    };
    for (const [key, input] of this.inputs) if (!this.touched.has(key)) input.value = values[key];
    if (draft.category) this.categories.value = draft.category;
    this.icon.empty();
    dot(this.icon, plugin.settings, { status: draft.status ?? "", category: draft.category ?? "" });
    this.lists.empty();
    for (const l of plugin.settings.lists) {
      const on = l.name.toLowerCase() === (draft.status ?? "").toLowerCase();
      const b = this.lists.createEl("button", { cls: "mp-chip", text: l.name, attr: { type: "button", "aria-pressed": String(on) } });
      b.style.setProperty("--mp-color", colorOf(plugin.settings, l.name));
      b.toggleClass("is-on", on);
      b.addEventListener("click", () => {
        this.draft.status = l.name;
        this.show();
      });
    }
    this.inputs.get("visited")!.closest<HTMLElement>(".mp-field")!.toggleClass("is-faint", !listOf(plugin.settings, draft.status ?? "")?.visited);
    this.checkDuplicate(this.inputs.get("name")!.value);
  }

  private checkDuplicate(name: string): void {
    this.duplicate.empty();
    const same = this.plugin.library.find(this.draft, name, this.draft.osm);
    if (!same || same.path === this.options.place?.path) return;
    this.duplicate.createSpan({ text: S.form.have(same.name) });
    textButton(this.duplicate, "", S.place.openNote, () => {
      this.close();
      void openNote(this.app, same.path);
    }, "is-quiet");
  }

  private async wait(coming: Promise<Draft | null>): Promise<void> {
    const turn = ++this.turn;
    this.busy.toggle(true);
    const more = await coming.catch(() => null);
    if (turn !== this.turn) return;
    this.busy.toggle(false);
    if (!more) return;
    const { status, favourite, category } = this.draft;
    this.draft = { ...this.draft, ...more, name: more.name || this.draft.name, status, favourite, category: this.touched.has("category") ? category : (more.category ?? category) };
    this.show();
  }

  /** Buttons for what is at the spot, so that nobody has to type the name. */
  private suggest(form: HTMLElement, found: Found[]): void {
    if (!found.length || !form.isConnected) return;
    const el = createDiv("mp-near");
    el.createDiv({ cls: "mp-label", text: S.form.isItOne });
    const row = el.createDiv("mp-near-row");
    for (const f of found.slice(0, 6)) {
      const category = this.plugin.providers.categoryName(f);
      const b = textButton(row, iconOf(this.plugin.settings, category), f.name, () => {
        this.touched.clear();
        this.draft = { ...this.draft, name: f.name, lat: f.lat, lng: f.lng, category, osm: f.osm };
        this.show();
        row.querySelectorAll(".is-on").forEach((x) => x.removeClass("is-on"));
        b.addClass("is-on");
        void this.wait(this.plugin.providers.draft(f));
      }, "is-quiet");
    }
    form.prepend(el);
  }

  private async save(open: boolean): Promise<void> {
    const value = (key: TextField) => this.inputs.get(key)!.value.trim();
    const at = parseCoordinates(value("coordinates"));
    if (!value("name")) {
      this.error.setText(S.form.needName);
      return this.inputs.get("name")!.focus();
    }
    if (!at) {
      this.error.setText(S.form.needCoordinates);
      this.contentEl.querySelector("details")!.open = true;
      return this.inputs.get("coordinates")!.focus();
    }
    const { place, onAdded } = this.options;
    const website = value("website");
    const draft: Draft = {
      ...this.draft,
      ...at,
      name: value("name"),
      address: value("address"),
      city: value("city"),
      country: value("country"),
      website: website && !/^https?:\/\//i.test(website) ? `https://${website}` : website,
      phone: value("phone"),
      hours: value("hours"),
      tags: value("tags").split(",").map((t) => t.trim().replace(/^#/, "").replace(/\s+/g, "-")).filter(Boolean),
      visited: this.touched.has("visited") ? readDates(value("visited")).sort() : this.draft.visited,
    };
    if (place) {
      await this.plugin.library.edit(place, draft);
      return this.close();
    }
    const file = await this.plugin.library.add(draft);
    void this.plugin.makeTable();
    new Notice(S.form.added(draft.name));
    this.close();
    onAdded?.(file.path);
    if (open) await openNote(this.app, file.path);
  }
}
