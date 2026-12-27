import { parseYaml, stringifyYaml, TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import type { Library } from "../src/library";
import { NoteStore } from "../src/note-store";
import { DEFAULTS, type Settings } from "../src/settings-data";
import { Engine } from "obsidian-lan-link/src/sync/engine";
import { checkUnit, keyFor, mergeText, readNote, SETUP, type Unit, writeNote } from "../src/units";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let clock = 1_000_000;

/** A vault in memory, with the parts of Obsidian that the store uses. */
class Vault {
  files = new Map<string, { file: TFile; text: string }>();
  trash: string[] = [];
  renamed: [string, string][] = [];
  onChange = () => {};
  onGone = (_: string, _to?: string) => {};
  /** What Obsidian knows about properties, which it finds out a moment later. */
  indexed = new Set<string>();

  write(path: string, text: string) {
    const file = this.files.get(path)?.file ?? new TFile(path);
    file.stat = { mtime: ++clock, ctime: 0, size: text.length };
    this.files.set(path, { file, text });
    setTimeout(() => (this.indexed.add(path), this.onChange()), 3);
  }
  place(path: string, props: Record<string, unknown> = {}, body = "\nHello\n") {
    this.write(path, `---\n${stringifyYaml({ coordinates: "41, 29", status: "Been", ...props })}---\n${body}`);
  }
  drop(path: string) {
    this.files.delete(path);
    this.onGone(path);
    this.onChange();
  }
  rename(path: string, to: string) {
    const f = this.files.get(path)!;
    this.files.delete(path);
    f.file.path = to;
    this.files.set(to, f);
    this.renamed.push([path, to]);
    this.onGone(path, to);
    setTimeout(() => (this.indexed.add(to), this.onChange()), 3);
  }
  note(path: string) {
    const f = this.files.get(path);
    return f ? readNote(path, f.text, parseYaml) : null;
  }
  app = {
    vault: {
      getFileByPath: (p: string) => this.files.get(p)?.file ?? null,
      getAbstractFileByPath: () => ({}),
      getFiles: () => [...this.files.values()].map((f) => f.file),
      createFolder: async () => {},
      cachedRead: async (f: TFile) => this.files.get(f.path)!.text,
      create: async (p: string, text: string) => {
        if (p.includes("?")) throw new Error("File name cannot contain ?");
        if (this.files.has(p)) throw new Error("File already exists");
        this.write(p, text);
      },
      process: async (f: TFile, run: (text: string) => string) => {
        const before = this.files.get(f.path)!.text;
        const after = run(before);
        if (after !== before) this.write(f.path, after);
      },
    },
    fileManager: { renameFile: async (f: TFile, to: string) => this.rename(f.path, to), trashFile: async (f: TFile) => (this.trash.push(this.files.get(f.path)!.text), this.drop(f.path)) },
  };
  library = { all: () => [...this.files.keys()].filter((p) => this.indexed.has(p) && this.note(p)).map((path) => ({ path })) } as unknown as Library;
}

class Phone {
  vault = new Vault();
  settings: Settings = DEFAULTS();
  peers = new Map<string, Phone>();
  asked: string[] = [];
  messages = 0;
  sync: Engine<Unit>;
  setupAt = 0;
  saved: unknown;
  constructor(readonly name: string, readonly device: string) {
    this.saved = { device };
    this.sync = this.open();
  }
  /** Obsidian starts, with what was saved before. */
  open(): Engine<Unit> {
    const store = new NoteStore(this.vault.app as never, this.vault.library, () => this.settings, { at: () => this.setupAt, save: async (u) => void (this.settings = { ...this.settings, ...u }) });
    void store.read();
    const sync = new Engine<Unit>({ store, partners: "ask", asked: (p) => void this.asked.push(p.name) }, { send: (m, to) => this.send(m, to), load: async () => this.saved, save: (m) => void (this.saved = JSON.parse(JSON.stringify(m))), patience: 1500 });
    // Collected for a moment, as the plugin does.
    let timer: ReturnType<typeof setTimeout>;
    this.vault.onChange = () => (clearTimeout(timer), (timer = setTimeout(() => this.sync.touch(), 20)));
    this.vault.onGone = (p, to) => store.had(p) && (to ? this.sync.moved(keyFor(p), keyFor(to)) : this.sync.deleted(keyFor(p)));
    return sync;
  }
  change(part: Partial<Settings>) {
    this.settings = { ...this.settings, ...part };
    this.setupAt = ++clock;
    this.sync.touch();
  }
  send(m: unknown, to: string) {
    const other = this.peers.get(to);
    if (!other) throw new Error("Not connected");
    const text = JSON.stringify(m);
    if (text.length > 60_000) throw new Error("Too long");
    this.messages++;
    setTimeout(() => other.peers.get(this.name) === this && other.sync.receive(JSON.parse(text), { id: this.name, name: this.name }), 1);
  }
  tell() {
    this.sync.setPeers([...this.peers.keys()].map((id) => ({ id, name: id })));
  }
  state(other: Phone) {
    return this.sync.devices.find((d) => d.id === other.name)?.state;
  }
  look() {
    return Object.fromEntries([...this.vault.files.keys()].sort().map((p) => [p, this.vault.note(p) ?? this.vault.files.get(p)!.text]));
  }
}
const connect = (a: Phone, b: Phone) => (a.peers.set(b.name, b), b.peers.set(a.name, a), a.tell(), b.tell());
const disconnect = (a: Phone, b: Phone) => (a.peers.delete(b.name), b.peers.delete(a.name), a.tell(), b.tell());
async function until(ok: () => boolean, ms = 4000) {
  for (const end = Date.now() + ms; !ok(); await sleep(5)) if (Date.now() > end) throw new Error("Took too long");
}
/** Nothing goes back and forth any more. */
async function quiet(...all: Phone[]) {
  const count = () => all.reduce((n, p) => n + p.messages, 0);
  for (const end = Date.now() + 6000; ; ) {
    const before = count();
    await sleep(450);
    if (count() === before && all.every((p) => p.sync.devices.every((d) => d.state === "synced"))) return;
    if (Date.now() > end) throw new Error("Never quiet");
  }
}
const same = (a: Phone, b: Phone) => (expect(a.look()).toEqual(b.look()), expect([a.settings.lists, a.settings.categories]).toEqual([b.settings.lists, b.settings.categories]));
async function pair(prepare: (a: Phone, b: Phone) => void = () => {}, leads = true) {
  const [a, b] = [new Phone("A", leads ? "aaaaaa" : "cccccc"), new Phone("B", "bbbbbb")];
  prepare(a, b);
  await sleep(10);
  connect(a, b);
  await until(() => a.state(b) === "off" && b.state(a) === "off");
  a.sync.setSync("B", true);
  await until(() => b.state(a) === "asked");
  return [a, b];
}
async function synced(prepare?: (a: Phone, b: Phone) => void, leads = true) {
  const [a, b] = await pair(prepare, leads);
  b.sync.setSync("A", true);
  await quiet(a, b);
  return [a, b];
}
/** Changes both while they can't talk. */
async function apart(a: Phone, b: Phone, run: () => void) {
  disconnect(a, b);
  run();
  await sleep(10);
  connect(a, b);
  await until(() => a.state(b) !== "absent");
  await quiet(a, b);
}

describe.concurrent("Syncing places", () => {
  it("sends nothing until both sides turned it on", async () => {
    const [a, b] = await pair((a) => a.vault.place("Places/Bar.md"));
    await sleep(100);
    expect([b.look(), b.asked, a.state(b)]).toEqual([{}, ["A"], "waiting"]);
  });

  for (const leads of [true, false]) {
    describe(leads ? "from the leading device" : "from the following device", () => {
      it("brings everything to both", async () => {
        const [a, b] = await synced((a, b) => (a.vault.place("Places/Bar.md", { tags: ["x"] }), a.vault.place("Trips/Rome/Colosseum.md"), b.vault.place("Places/Café.md"), b.vault.write("Diary.md", "private")), leads);
        expect(Object.keys(a.look())).toEqual(["Places/Bar.md", "Places/Café.md", "Trips/Rome/Colosseum.md"]);
        expect(b.vault.files.get("Diary.md")!.text).toBe("private");
        b.vault.files.delete("Diary.md");
        same(a, b);
      });
      it("passes on changes, moves and deletions", async () => {
        const [a, b] = await synced((a) => (a.vault.place("Places/Bar.md"), a.vault.place("Places/Old.md"), a.vault.place("Places/Shut.md")), leads);
        a.vault.place("Places/Bar.md", { status: "Want to go" }, "\nNew text\n");
        a.vault.rename("Places/Old.md", "Trips/New.md");
        a.vault.drop("Places/Shut.md");
        await quiet(a, b);
        same(a, b);
        expect(b.vault.note("Places/Bar.md")).toMatchObject({ props: { status: "Want to go" }, body: "\nNew text\n" });
        expect(b.vault.renamed).toEqual([["Places/Old.md", "Trips/New.md"]]);
        expect(Object.keys(b.look())).toEqual(["Places/Bar.md", "Trips/New.md"]);
        expect(b.vault.trash).toHaveLength(1);
      });
      it("keeps what both changed apart from each other", async () => {
        const [a, b] = await synced((a) => a.vault.place("Bar.md", { visited: ["2026-01-01"], phone: "1", favourite: true }, "\nTop\n\nEnd\n"), leads);
        await apart(a, b, () => {
          a.vault.place("Bar.md", { visited: ["2026-01-01", "2026-02-02"], phone: "2", favourite: true }, "\nTop\nfrom A\n\nEnd\n");
          b.vault.place("Bar.md", { visited: ["2026-01-01", "2026-03-03"], phone: "1", city: "İzmir" }, "\nTop\nfrom B\n\nEnd\n");
        });
        same(a, b);
        const { props, body } = a.vault.note("Bar.md")!;
        expect(props).toMatchObject({ phone: "2", city: "İzmir", status: "Been" });
        expect(props.favourite).toBeUndefined();
        expect([...(props.visited as string[])].sort()).toEqual(["2026-01-01", "2026-02-02", "2026-03-03"]);
        expect(body).toBe("\nTop\nfrom B\nfrom A\n\nEnd\n");
      });
      it("doesn't delete what was changed on the other device", async () => {
        const [a, b] = await synced((a) => (a.vault.place("Bar.md"), a.vault.place("Gone.md")), leads);
        await apart(a, b, () => (a.vault.drop("Bar.md"), a.vault.drop("Gone.md"), b.vault.place("Bar.md", { phone: "5" })));
        same(a, b);
        expect(Object.keys(a.look())).toEqual(["Bar.md"]);
      });
      it("has the lists and categories of both", async () => {
        const list = (name: string) => ({ name, color: "#112233", visited: false });
        const [a, b] = await synced((a, b) => (a.change({ lists: [...DEFAULTS().lists, list("Skip")] }), b.change({ lists: [...DEFAULTS().lists, list("Again")], categories: DEFAULTS().categories.filter((c) => c.id !== "hotel") })), leads);
        same(a, b);
        expect(a.settings.lists.map((l) => l.name).sort()).toEqual(["Again", "Been", "Skip", "Want to go"]);
        expect(a.settings.categories.some((c) => c.id === "hotel")).toBe(false);
        a.change({ lists: a.settings.lists.filter((l) => l.name !== "Again") });
        await quiet(a, b);
        same(a, b);
        expect(b.settings.lists.some((l) => l.name === "Again")).toBe(false);
      });
    });
  }

  it("remembers what was deleted right after a restart, without a connection", async () => {
    const [a, b] = await synced((a) => (a.vault.place("Bar.md"), a.vault.place("Café.md")));
    await sleep(400);
    disconnect(a, b);
    a.sync.close();
    a.sync = a.open();
    await sleep(10);
    a.vault.drop("Bar.md");
    connect(a, b);
    await until(() => a.state(b) !== "absent");
    await quiet(a, b);
    expect([Object.keys(a.look()), Object.keys(b.look())]).toEqual([["Café.md"], ["Café.md"]]);
  });
  it("never writes over a note that isn't a place", async () => {
    const [a, b] = await synced((a, b) => (a.vault.place("Bar.md"), a.vault.place("Other.md"), b.vault.write("Bar.md", "My own text")));
    expect(b.vault.files.get("Bar.md")!.text).toBe("My own text");
    expect(b.vault.note("Other.md")).not.toBeNull();
    expect(a.vault.note("Bar.md")).not.toBeNull();
    expect(a.sync.devices[0].left).toBe(1);
    expect(b.sync.devices[0].left).toBe(1);
  });
  it("goes on if a name isn't allowed on the other system", async () => {
    const [a, b] = await synced((a) => (a.vault.place("What?.md"), a.vault.place("Bar.md")));
    expect(Object.keys(b.look())).toEqual(["Bar.md"]);
    expect(a.vault.note("What?.md")).not.toBeNull();
  });
  it("doesn't make a note twice if only capital letters differ", async () => {
    const [a, b] = await synced((a, b) => (a.vault.place("Places/Bar.md"), b.vault.place("places/bar.md")));
    expect(Object.keys(a.look())).toHaveLength(1);
    same(a, b);
  });
  it("passes a deletion on to a third device", async () => {
    const [a, b] = await synced((a) => a.vault.place("Bar.md"));
    const c = new Phone("C", "dddddd");
    connect(b, c);
    await until(() => b.state(c) === "off" && c.state(b) === "off");
    b.sync.setSync("C", true);
    c.sync.setSync("B", true);
    await quiet(a, b, c);
    expect(Object.keys(c.look())).toEqual(["Bar.md"]);
    a.vault.drop("Bar.md");
    await quiet(a, b, c);
    expect([a.look(), b.look(), c.look()]).toEqual([{}, {}, {}]);
  });
  it("syncs hundreds of places", async () => {
    const [a, b] = await synced((a, b) => {
      for (let i = 0; i < 400; i++) (i % 2 ? a : b).vault.place(`Places/${i}.md`, { address: `Street ${i}` }, `\n${"text ".repeat(i)}\n`);
    });
    expect(Object.keys(a.look())).toHaveLength(400);
    same(a, b);
  });
});

describe("What comes from another device", () => {
  const note = { path: "A.md", props: { coordinates: "1, 2" }, body: "" };
  it("is only taken if it is a place inside of the vault", () => {
    expect(checkUnit("a.md", note)).toEqual(note);
    for (const path of ["../A.md", ".obsidian/A.md", "x/.trash/A.md", "/A.md", "A.js", "a\\A.md", "x//A.md"]) expect(checkUnit(keyFor(path), { ...note, path }), path).toBeNull();
    expect(checkUnit("b.md", note)).toBeNull();
    expect(checkUnit("a.md", { ...note, props: {} })).toBeNull();
    expect(checkUnit(SETUP, { lists: [], categories: [] })).toBeNull();
    expect(checkUnit(SETUP, { lists: [{ name: "X", color: "url(x)" }], categories: [{ name: "Y", icon: "<b>", criteria: [{ name: "Z", weight: 99 }] }] })).toEqual({
      lists: [{ name: "X", color: "#7d8590", visited: false }],
      categories: [{ id: "", name: "Y", icon: "map-pin", criteria: [{ name: "Z", weight: 1 }] }],
    });
  });
});

describe("Notes and texts", () => {
  it("are read and written without a difference", () => {
    const text = '---\n"status": "Been"\n"coordinates": "1, 2"\n---\n\nHi\n---\nmore';
    const unit = readNote("A.md", text, parseYaml)!;
    expect(unit.body).toBe("\nHi\n---\nmore");
    expect(writeNote({ ...unit, props: { coordinates: "1, 2", status: "Been" } }, stringifyYaml, unit.props)).toBe(text);
    expect(readNote("A.md", "no properties", parseYaml)).toBeNull();
  });
  it("lose nothing when they are put together", () => {
    expect(mergeText("a\nb\nc", "a\nc")).toBe("a\nb\nc");
    expect(mergeText("a\nc", "a\nb\nc")).toBe("a\nb\nc");
    expect(mergeText("a\nx\nc", "a\ny\nc")).toBe("a\nx\ny\nc");
    expect(mergeText("new", "old")).toBe("new\nold");
    expect(mergeText("same", "same")).toBe("same");
  });
});
