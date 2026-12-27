import { Component, Modal } from "obsidian";
import type MyPlaces from "./main";
import type { Place } from "./place";
import { ScoreTable } from "./score-table";

export class ScoreModal extends Modal {
  private parts = new Component();
  constructor(private plugin: MyPlaces, private place: Place) {
    super(plugin.app);
  }

  onOpen(): void {
    this.modalEl.addClass("mp-modal");
    this.setTitle(this.place.name);
    this.parts.load();
    const table = new ScoreTable(this.contentEl, this.plugin.library, () => this.plugin.settings, () => this.place.path);
    this.parts.addChild(table);
  }

  onClose(): void {
    // What is still being typed counts too.
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.parts.unload();
    this.contentEl.empty();
  }
}
