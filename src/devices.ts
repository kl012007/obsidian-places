import { Component, debounce, Notice } from "obsidian";
import { LanLinkClient } from "obsidian-lan-link/src/client";
import type MyPlaces from "./main";
import { NoteStore } from "./note-store";
import { S } from "./strings";
import { keyFor, type Unit } from "./units";

/** When the lists or categories were last changed. This belongs to this vault on this device, so it isn't in the settings. */
const SETUP_AT = "my-places-setup-at";

/** Syncing, which LAN Link does. */
export class Devices extends Component {
  client: LanLinkClient<Unit> | null = null;
  private listeners = new Set<() => void>();
  private tell = debounce(() => this.listeners.forEach((l) => l()), 100);

  constructor(private plugin: MyPlaces) {
    super();
  }

  onload(): void {
    this.plugin.app.workspace.onLayoutReady(() => this.start());
  }

  private start(): void {
    const { plugin } = this;
    const { app, library } = plugin;
    const store = new NoteStore(app, library, () => plugin.settings, {
      at: () => Number(app.loadLocalStorage(SETUP_AT)) || 0,
      save: (unit) => plugin.save(unit),
    });
    // From now on it knows which notes are places, and so what is deleted.
    void store.read();
    const client = (this.client = new LanLinkClient<Unit>(plugin, plugin.manifest.id, {
      store,
      partners: "ask",
      changed: () => this.tell(),
      asked: (from) => void new Notice(S.sync.asks(from.name), 12_000),
    }).start());
    this.setupChanged = () => {
      app.saveLocalStorage(SETUP_AT, Date.now());
      client.touch();
    };
    this.registerEvent(
      app.vault.on("delete", (file) => {
        if (store.had(file.path)) client.deleted(keyFor(file.path));
      })
    );
    this.registerEvent(
      app.vault.on("rename", (file, before) => {
        if (store.had(before)) client.moved(keyFor(before), keyFor(file.path));
        client.touch();
      })
    );
    this.register(library.onChange(() => client.touch()));
  }

  /** The lists or categories changed. */
  setupChanged: () => void = () => {};

  syncNow(): void {
    const { client } = this;
    if (!client?.sync) {
      const old = client?.state === "old";
      new Notice(old ? `${S.sync.old}. ${S.sync.oldHint}` : `${S.sync.missing}. ${S.sync.missingHint}`, 8000);
    } else if (!client.sync.syncNow()) {
      if (client.sync.devices.length) new Notice(S.sync.nobodyOn, 8000);
      else client.open();
    }
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}
