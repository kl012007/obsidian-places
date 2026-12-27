import { type MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import { addVisit, facts, googleLink, listPill, picture } from "./card";
import type MyPlaces from "./main";
import { PlaceModal } from "./place-modal";
import { ScoreTable } from "./score-table";
import { S } from "./strings";
import { iconButton, scoreBadge, star, textButton } from "./ui";

/** What the ```place block in a note shows: the place at the top, its scoring table below. */
export class PlaceBlock extends MarkdownRenderChild {
  private seen = "";
  private head!: HTMLElement;
  private table: ScoreTable | null = null;
  private show: string[];
  private path: string;

  constructor(el: HTMLElement, source: string, context: MarkdownPostProcessorContext, private plugin: MyPlaces) {
    super(el);
    this.path = context.sourcePath;
    const line = source.match(/^\s*show:\s*(.+)$/m)?.[1] ?? "picture, details, scores";
    this.show = line.toLowerCase().split(",").map((w) => w.trim());
  }

  onload(): void {
    this.containerEl.addClass("mp-block");
    this.head = this.containerEl.createDiv();
    // The note may be renamed while it is open.
    this.registerEvent(this.plugin.app.vault.on("rename", (file, before) => void (before === this.path && (this.path = file.path))));
    this.register(this.plugin.library.onChange(() => this.update()));
    this.update();
  }

  private update(): void {
    const { plugin, head } = this;
    const place = plugin.library.get(this.path);
    const now = place ? JSON.stringify(place) : plugin.library.ready ? "none" : "";
    if (now === this.seen) return;
    this.seen = now;
    head.empty();
    if (!place) {
      if (now) head.createDiv({ cls: "mp-loading", text: S.place.notAPlace });
      return;
    }
    if (this.show.includes("details")) {
      const card = head.createDiv("mp-note-card");
      const main = card.createDiv("mp-note-main");
      const state = main.createDiv("mp-card-state");
      scoreBadge(state, place.score, "is-big");
      listPill(state, plugin, place);
      star(state, place.favourite, place.favourite ? S.place.unfavourite : S.place.favourite, () => void plugin.library.setFavourite(place.path, !place.favourite));
      state.createSpan("mp-gap");
      iconButton(state, "pencil", S.place.edit, () => new PlaceModal(plugin, place, { place }).open());
      facts(main, place);
      const buttons = main.createDiv("mp-card-buttons");
      textButton(buttons, "map", S.place.showOnMap, () => void plugin.showOnMap(place.path));
      textButton(buttons, "calendar-check", S.place.visitToday, () => void addVisit(plugin.library, place));
      textButton(buttons, "navigation", S.place.directions, () => void window.open(googleLink(place)));
      if (this.show.includes("picture")) picture(card, place.image, place.name);
    } else if (this.show.includes("picture")) picture(head, place.image, place.name);
    if (this.show.includes("scores") && !this.table) {
      this.table = this.addChild(new ScoreTable(this.containerEl, plugin.library, () => plugin.settings, () => this.path));
    }
  }
}
