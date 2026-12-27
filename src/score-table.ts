import { Component, setIcon } from "obsidian";
import type { Library } from "./library";
import type { Place } from "./place";
import { formatScore, grade, keyOf, readScore, type ScoreRow, scoreRows, total } from "./score";
import { categoryOf, type Settings } from "./settings-data";
import { S } from "./strings";
import { iconButton, textButton } from "./ui";

/** The table with a score for each row and the weighted total. What is typed goes straight into the note's properties. */
export class ScoreTable extends Component {
  private el: HTMLElement;
  private shape = "";
  /** What was just typed, until the note says the same. */
  private waiting = new Map<string, number | null>();
  private cells = new Map<string, (row: ScoreRow) => void>();
  private showTotal: (score: number | null) => void = () => undefined;

  constructor(parent: HTMLElement, private library: Library, private settings: () => Settings, private path: () => string) {
    super();
    this.el = parent.createDiv("mp-scores");
  }

  onload(): void {
    this.register(this.library.onChange(() => this.update()));
    this.update();
  }

  private get place(): Place | undefined {
    return this.library.get(this.path());
  }

  private rows(place: Place): ScoreRow[] {
    const criteria = categoryOf(this.settings(), place.category)?.criteria ?? [];
    return scoreRows(criteria, place.scores, place.weights);
  }

  /** Changes only the numbers if the rows are the same, so that the field someone types in stays. */
  update(): void {
    const { place } = this;
    if (!place) return;
    const rows = this.rows(place);
    const shape = JSON.stringify([place.category, rows.map((r) => [r.key, r.name, r.own])]);
    if (shape !== this.shape) this.draw(place, rows);
    this.shape = shape;
    for (const row of rows) {
      if (this.waiting.has(row.key)) {
        if (this.waiting.get(row.key) === row.score) this.waiting.delete(row.key);
        else row.score = this.waiting.get(row.key)!;
      }
      this.cells.get(row.key)?.(row);
    }
    this.showTotal(total(rows) ?? place.score);
  }

  private setScore(key: string, score: number | null): void {
    this.waiting.set(key, score);
    this.update();
    void this.library.setScore(this.path(), key, score).finally(() => window.setTimeout(() => (this.waiting.delete(key), this.update()), 1500));
  }

  private draw(place: Place, rows: ScoreRow[]): void {
    const { el } = this;
    el.empty();
    this.cells.clear();
    const table = el.createEl("table", "mp-score-table");
    const head = table.createEl("thead").createEl("tr");
    head.createEl("th", { text: S.scores.criterion });
    head.createEl("th", { text: S.scores.score });
    head.createEl("th", { text: S.scores.weight, cls: "mp-weight-cell" });
    head.createEl("th", { attr: { "aria-hidden": "true" } });
    const body = table.createEl("tbody");
    for (const row of rows) this.row(body, row);

    const foot = table.createEl("tfoot").createEl("tr");
    foot.createEl("th", { text: S.scores.total, attr: { scope: "row" } });
    const sum = foot.createEl("td", { attr: { colspan: "3" } }).createDiv("mp-total");
    const value = sum.createSpan("mp-total-value");
    const hint = sum.createSpan("mp-total-hint");
    this.showTotal = (score) => {
      value.setText(formatScore(score));
      if (score === null) delete value.dataset.grade;
      else value.dataset.grade = String(grade(score));
      hint.setText(score === null ? S.scores.notYet : S.scores.out);
    };

    const tools = el.createDiv("mp-score-tools");
    this.adder(tools);
    if (Object.keys(place.weights).length || rows.some((r) => r.own)) {
      textButton(tools, "rotate-ccw", S.scores.reset, () => void this.library.resetRows(this.path()), "is-quiet");
    }
  }

  private row(body: HTMLElement, { key, name, own }: ScoreRow): void {
    const tr = body.createEl("tr");
    tr.createEl("th", { text: name, attr: { scope: "row" } });

    const cell = tr.createEl("td", "mp-score-cell").createDiv("mp-score-edit");
    const bar = cell.createDiv({ cls: "mp-bar", attr: { "aria-hidden": "true" } });
    const steps = Array.from({ length: 10 }, (_, i) => {
      const s = bar.createSpan("mp-bar-step");
      s.createSpan();
      s.addEventListener("click", (e) => {
        e.stopPropagation();
        // The left half of a step is a half point. Tapping what is there already takes it away.
        const box = s.getBoundingClientRect();
        const half = e.clientX - box.left < box.width / 2 && box.width > 15 ? 0.5 : 0;
        const score = i + 1 - half;
        this.setScore(key, now === score ? null : score);
      });
      return s;
    });
    const input = cell.createEl("input", { cls: "mp-number", attr: { type: "text", inputmode: "decimal", placeholder: S.scores.none, "aria-label": S.scores.scoreOf(name), maxlength: "4" } });
    let now: number | null = null;
    const type = () => {
      const score = input.value.trim() ? readScore(input.value) : null;
      if (score === null && input.value.trim()) input.value = now === null ? "" : String(now);
      else if (score !== now) this.setScore(key, score);
      else input.value = now === null ? "" : String(now);
    };
    input.addEventListener("change", type);
    input.addEventListener("focus", () => input.select());

    const weight = tr.createEl("td", "mp-weight-cell").createEl("input", { cls: "mp-number mp-weight", attr: { type: "text", inputmode: "decimal", "aria-label": S.scores.weightOf(name), maxlength: "4" } });
    let counts = 1;
    weight.addEventListener("change", () => {
      const w = readScore(weight.value);
      const usual = categoryOf(this.settings(), this.place?.category ?? "")?.criteria.find((c) => keyOf(c.name) === key)?.weight;
      if (w && w !== counts) void this.library.setWeight(this.path(), key, w === usual ? null : w);
      else weight.value = String(counts);
    });
    weight.addEventListener("focus", () => weight.select());
    for (const field of [input, weight]) {
      field.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") field.blur();
        const by = e.key === "ArrowUp" ? 0.5 : e.key === "ArrowDown" ? -0.5 : 0;
        if (!by) return;
        e.preventDefault();
        field.value = String(readScore(Number(field.value.replace(",", ".")) + by) || (field === weight ? 0.5 : 0));
        field.dispatchEvent(new Event("change"));
      });
    }
    iconButton(tr.createEl("td", "mp-row-tools"), "x", S.scores.removeRow, () => void this.library.dropRow(this.path(), key, own));

    this.cells.set(key, (row) => {
      now = row.score;
      counts = row.weight;
      if (document.activeElement !== input) input.value = now === null ? "" : String(now);
      if (document.activeElement !== weight) weight.value = String(counts);
      if (now === null) delete bar.dataset.grade;
      else bar.dataset.grade = String(grade(now));
      steps.forEach((s, i) => s.style.setProperty("--fill", `${Math.max(0, Math.min(1, (now ?? 0) - i)) * 100}%`));
    });
  }

  private adder(parent: HTMLElement): void {
    const form = parent.createEl("form", "mp-add-row");
    const input = form.createEl("input", { attr: { type: "text", placeholder: S.scores.rowName, "aria-label": S.scores.addRow, maxlength: "40" } });
    const button = form.createEl("button", { cls: "mp-button is-quiet", attr: { type: "submit" } });
    setIcon(button.createSpan("mp-button-icon"), "plus");
    button.createSpan({ text: S.scores.addRow });
    input.addEventListener("keydown", (e) => e.stopPropagation());
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const key = keyOf(input.value);
      if (!key) return input.focus();
      input.value = "";
      // A row that was left out comes back with the weight of its category.
      const usual = categoryOf(this.settings(), this.place?.category ?? "")?.criteria.some((c) => keyOf(c.name) === key);
      void this.library.setWeight(this.path(), key, usual ? null : 1);
    });
  }
}
