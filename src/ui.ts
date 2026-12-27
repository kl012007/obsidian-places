import { setIcon, setTooltip } from "obsidian";
import { formatScore, grade } from "./score";
import { categoryOf, listOf, NO_LIST, type Settings } from "./settings-data";
import type { Place } from "./place";

export function iconButton(parent: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => void, cls = ""): HTMLButtonElement {
  const b = parent.createEl("button", { cls: `mp-icon-button ${cls}`, attr: { "aria-label": label, type: "button" } });
  setIcon(b, icon);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}

export function textButton(parent: HTMLElement, icon: string, text: string, onClick: (e: MouseEvent) => void, cls = ""): HTMLButtonElement {
  const b = parent.createEl("button", { cls: `mp-button ${cls}`, attr: { type: "button" } });
  if (icon) setIcon(b.createSpan({ cls: "mp-button-icon" }), icon);
  b.createSpan({ text });
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}

export const colorOf = (settings: Settings, status: string): string => listOf(settings, status)?.color ?? NO_LIST;
export const iconOf = (settings: Settings, category: string): string => categoryOf(settings, category)?.icon ?? "map-pin";

/** The same round dot as on the map. */
export function dot(parent: HTMLElement, settings: Settings, p: Pick<Place, "status" | "category">): HTMLElement {
  const el = parent.createSpan("mp-dot");
  el.style.setProperty("--mp-color", colorOf(settings, p.status));
  setIcon(el, iconOf(settings, p.category));
  return el;
}

export function scoreBadge(parent: HTMLElement, score: number | null, cls = ""): HTMLElement {
  const el = parent.createSpan({ cls: `mp-score ${cls}`, text: formatScore(score) });
  if (score === null) el.addClass("is-empty");
  else el.dataset.grade = String(grade(score));
  return el;
}

export function star(parent: HTMLElement, on: boolean, label: string, onClick: () => void): HTMLButtonElement {
  const b = iconButton(parent, "star", label, onClick, "mp-star");
  b.toggleClass("is-on", on);
  b.setAttribute("aria-pressed", String(on));
  return b;
}

export const tip = setTooltip;

/** 2026-05-01 as a date people read, or as much of it as there is. */
export function showDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!m) return String(y);
  return new Date(y, m - 1, d || 1).toLocaleDateString("en", { year: "numeric", month: "short", ...(d ? { day: "numeric" } : {}) });
}

/** Opening hours as OpenStreetMap writes them, one line for each part. */
export const hourLines = (hours: string): string[] =>
  hours
    .split(/\s*;\s*/)
    .filter(Boolean)
    .map((l) => l.replace(/(\d)-(\d)/g, "$1–$2").replace(/\b([A-Z][a-z])-([A-Z][a-z])\b/g, "$1–$2").replace(/,(?=\S)/g, ", "));

export const webAddress = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, "").replace(/[/?#].*$/, "");
