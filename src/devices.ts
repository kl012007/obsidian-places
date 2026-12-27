import { Component, debounce, Notice } from "obsidian";
import type MyPlaces from "./main";
import { NoteStore } from "./note-store";
import { S } from "./strings";
import { type Peer, readMemory, Sync } from "./sync";
import { keyFor } from "./units";

const LINK = "lan-link";
const MEMORY = "my-places-sync";

/** The part of LAN Link's API that is used here. See github.com/kl012007/obsidian-lan-link */
interface LanLink {
  version: number;
  open(): void;
  channel(id: string): {
    send(data: unknown, to?: string): void;
    onMessage(cb: (data: unknown, from?: Peer) => void): () => void;
    /** Came with LAN Link 0.4.0. */
    onPeers?(cb: (peers: Peer[]) => void): () => void;
  };
}

/** Connects the syncing to Obsidian and to LAN Link. */
export class Devices extends Component {
  sync: Sync | null = null;
  private lanLink: LanLink | null = null;
  private channel: ReturnType<LanLink["channel"]> | null = null;
  private detach: (() => void)[] = [];
  private listeners = new Set<() => void>();
  private tell = debounce(() => this.listeners.forEach((l) => l()), 100);
  private touch = debounce(() => this.sync?.touch(), 1500, true);

  constructor(private plugin: MyPlaces) {
    super();
  }

  onload(): void {
    this.plugin.app.workspace.onLayoutReady(() => this.start());
  }
  onunload(): void {
    this.detach.forEach((run) => run());
    this.sync?.stop();
  }

  private start(): void {
    const { app, library } = this.plugin;
    // This belongs to this vault on this device. Plugin settings get copied along with a vault, and this must not.
    const memory = readMemory(app.loadLocalStorage(MEMORY));
    const save = () => app.saveLocalStorage(MEMORY, memory);
    save();
    const store = new NoteStore(app, library, () => this.plugin.settings, {
      at: () => memory.setupAt,
      save: (unit) => this.plugin.save(unit),
    });
    const send = (message: unknown, to: string) => {
      if (!this.channel) throw new Error("Not connected");
      this.channel.send(message, to);
    };
    this.sync = new Sync(store, memory, send, { changed: () => this.tell(), save, asked: (from) => void new Notice(S.sync.asks(from.name), 12_000) });
    this.setupChanged = () => {
      memory.setupAt = Date.now();
      save();
      this.touch();
    };
    const gone = (path: string) => this.sync?.deleted(keyFor(path));
    this.registerEvent(
      app.vault.on("delete", (file) => {
        gone(file.path);
        this.touch();
      })
    );
    this.registerEvent(
      app.vault.on("rename", (file, before) => {
        if (keyFor(file.path) !== keyFor(before)) gone(before);
        this.touch();
      })
    );
    this.register(library.onChange(() => this.touch()));
    this.attach();
    this.registerEvent(app.workspace.on("lan-link:ready" as "quit", () => this.attach()));
    // LAN Link can be turned off or updated at any time, and says nothing then.
    this.registerInterval(window.setInterval(() => this.findLink() !== this.lanLink && this.attach(), 2000));
  }

  /** The lists or categories changed. */
  setupChanged: () => void = () => {};

  private findLink(): LanLink | null {
    return (this.plugin.app as unknown as { plugins: { plugins: Record<string, { api?: LanLink } | undefined> } }).plugins.plugins[LINK]?.api ?? null;
  }
  private attach(): void {
    this.detach.forEach((run) => run());
    [this.detach, this.channel] = [[], null];
    this.lanLink = this.findLink();
    const channel = this.lanLink?.version === 1 ? this.lanLink.channel(this.plugin.manifest.id) : null;
    if (channel?.onPeers) {
      this.channel = channel;
      this.detach = [channel.onMessage((data, from) => this.sync?.receive(data, from)), channel.onPeers((peers) => this.sync?.setPeers(peers))];
    } else this.sync?.setPeers([]);
    this.tell();
  }

  get link(): "ready" | "old" | "missing" {
    return this.channel ? "ready" : this.lanLink ? "old" : "missing";
  }
  openLink(): void {
    this.lanLink?.open();
  }
  syncNow(): void {
    if (this.link !== "ready") new Notice(this.link === "old" ? `${S.sync.old}. ${S.sync.oldHint}` : `${S.sync.missing}. ${S.sync.missingHint}`, 8000);
    else if (!this.sync?.devices.length) this.openLink();
    else this.sync.syncNow();
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}
