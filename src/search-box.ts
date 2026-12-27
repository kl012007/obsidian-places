import { Component, setIcon } from "obsidian";
import { format, type LatLng } from "./geo";
import { directLink, isShortLink, type Linked } from "./links";
import type MyPlaces from "./main";
import { matches, type Place, sortPlaces } from "./place";
import type { Found } from "./providers";
import { S } from "./strings";
import { dot, iconButton, iconOf, scoreBadge } from "./ui";

interface SearchEvents {
  /** Where the map is, so that things nearby come first. */
  near(): (LatLng & { zoom: number }) | null;
  own(place: Place): void;
  found(found: Found): void;
  linked(linked: Linked): void;
}

interface Suggestion {
  icon: string;
  title: string;
  sub: string;
  go: () => void;
  /** A heading above this one. */
  head?: string;
  place?: Place;
  /** Enter takes this one without choosing it first. */
  only?: boolean;
}

/** One box for your own places, for places on the map, and for links and coordinates. */
export class SearchBox extends Component {
  private input: HTMLInputElement;
  private clear: HTMLElement;
  private results: HTMLElement;
  private list: Suggestion[] = [];
  private note = "";
  private active = -1;
  /** Counts what was typed, so that late answers for something older are ignored. */
  private turn = 0;

  constructor(private parent: HTMLElement, private plugin: MyPlaces, private events: SearchEvents) {
    super();
    const box = parent.createDiv("mp-search");
    setIcon(box.createSpan("mp-search-icon"), "search");
    this.input = box.createEl("input", {
      attr: { type: "text", placeholder: S.map.search, "aria-label": S.map.search, enterkeyhint: "search", autocomplete: "off", spellcheck: "false" },
    });
    this.clear = iconButton(box, "x", S.map.clear, () => this.focus());
    this.clear.hide();
    this.results = parent.createDiv("mp-results");
    this.results.hide();
  }

  onload(): void {
    this.input.addEventListener("input", () => this.typed());
    this.input.addEventListener("focus", () => this.input.value.trim() && this.results.toggle(this.list.length > 0 || !!this.note));
    this.input.addEventListener("keydown", (e) => this.key(e));
    this.registerDomEvent(this.parent.doc, "pointerdown", (e) => {
      if (!this.parent.contains(e.target as Node)) this.results.hide();
    });
  }

  focus(text = ""): void {
    this.input.value = text;
    this.input.focus();
    this.typed();
  }

  private close(): void {
    this.turn++;
    this.input.value = "";
    this.input.blur();
    this.clear.hide();
    this.draw([]);
  }

  private key(e: KeyboardEvent): void {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = this.list.length;
      if (n) this.active = this.active < 0 && e.key === "ArrowUp" ? n - 1 : (this.active + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      this.draw(this.list, this.note, true);
    } else if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      const chosen = this.list[this.active] ?? this.list.find((s) => s.only);
      if (chosen) chosen.go();
      else void this.searchOnline(this.input.value.trim());
    } else if (e.key === "Escape") {
      this.results.hide();
      this.input.blur();
    }
  }

  private typed(): void {
    const query = this.input.value.trim();
    const turn = ++this.turn;
    const { plugin } = this;
    this.clear.toggle(!!this.input.value);
    if (!query) return this.draw([]);
    const direct = this.direct(query);
    if (direct) return this.draw([direct]);
    const mine = this.mine(query);
    if (plugin.settings.search === "off") return this.draw(mine, mine.length ? "" : S.map.nothing);
    const ask: Suggestion = { icon: "search", title: S.map.searchFor(query), sub: S.map.pressEnter, go: () => void this.searchOnline(query) };
    if (query.length < 3 || !plugin.providers.whileTyping) return this.draw([...mine, ask]);
    this.draw(mine, S.map.searching);
    window.setTimeout(() => {
      const stale = () => turn !== this.turn;
      if (stale()) return;
      plugin.providers
        .suggest(query, this.events.near(), stale)
        .catch(() => [])
        .then((found) => stale() || this.draw([...mine, ...this.asSuggestions(found), ask]))
        .catch(console.error);
    }, 350);
  }

  private mine(query: string): Suggestion[] {
    return sortPlaces(this.plugin.library.all().filter((p) => matches(p, query)), "score", () => 0)
      .slice(0, 4)
      .map((p, i): Suggestion => ({
        icon: "", place: p, title: p.name, sub: [p.category, p.city].filter(Boolean).join(" · "), head: i ? undefined : S.map.yours,
        go: () => {
          this.close();
          this.events.own(p);
        },
      }));
  }

  private asSuggestions(found: Found[]): Suggestion[] {
    return found.map((f, i) => ({
      icon: iconOf(this.plugin.settings, this.plugin.providers.categoryName(f)),
      title: f.name,
      sub: [f.address, f.city, f.country].filter((v, j, all) => v && v !== f.name && all.indexOf(v) === j).join(", "),
      head: i ? undefined : S.map.online,
      go: () => {
        this.close();
        this.events.found(f);
      },
    }));
  }

  private async searchOnline(query: string): Promise<void> {
    if (!query || this.plugin.settings.search === "off") return;
    const turn = ++this.turn;
    const mine = this.mine(query);
    this.draw(mine, S.map.searching);
    try {
      const found = await this.plugin.providers.search(query, this.events.near());
      if (turn === this.turn) this.draw([...mine, ...this.asSuggestions(found)], found.length ? "" : S.map.nothing);
    } catch (e) {
      if (turn === this.turn) this.draw(mine, S.map.searchFailed((e as Error).message));
    }
  }

  /** Coordinates and links mean one place, so there is nothing to search for. */
  private direct(query: string): Suggestion | null {
    if (isShortLink(query)) {
      return {
        icon: "link", title: S.map.shortLink, sub: S.map.shortLinkHint, only: true,
        go: async () => {
          this.draw([], S.map.searching);
          const linked = await this.plugin.providers.follow(query).catch(() => null);
          if (!linked) return this.draw([], S.map.linkFailed);
          this.close();
          this.events.linked(linked);
        },
      };
    }
    const linked = directLink(query);
    if (!linked) return /^https?:\/\//i.test(query) ? { icon: "link", title: S.map.linkFailed, sub: "", only: true, go: () => undefined } : null;
    const where = linked.at ? S.map.addAt(format(linked.at)) : S.map.fromLink;
    return {
      icon: linked.at ? "map-pin-plus" : "link", title: linked.name || where, sub: linked.name ? where : S.map.fromLink, only: true,
      go: () => {
        this.close();
        this.events.linked(linked);
      },
    };
  }

  private draw(list: Suggestion[], note = "", keep = false): void {
    if (!keep) this.active = -1;
    this.list = list;
    this.note = note;
    const el = this.results;
    el.empty();
    list.forEach((s, i) => {
      if (s.head) el.createDiv({ cls: "mp-results-head", text: s.head });
      const b = el.createEl("button", { cls: "mp-result", attr: { type: "button" } });
      b.toggleClass("is-active", i === this.active);
      if (s.place) dot(b, this.plugin.settings, s.place);
      else setIcon(b.createSpan("mp-result-icon"), s.icon);
      const text = b.createDiv("mp-result-text");
      text.createDiv({ cls: "mp-result-title", text: s.title });
      if (s.sub) text.createDiv({ cls: "mp-result-sub", text: s.sub });
      if (s.place) scoreBadge(b, s.place.score);
      b.addEventListener("click", s.go);
    });
    if (note) el.createDiv({ cls: "mp-results-note", text: note });
    el.toggle(list.length > 0 || !!note);
  }
}
