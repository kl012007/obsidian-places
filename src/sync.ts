import { type Base, baseOf, checkUnit, contentSum, type Key, merge, type NoteUnit, SETUP, sumOf, type Unit } from "./units";
import { Wire } from "./wire";

export interface Peer {
  id: string;
  name: string;
}
export interface Entry {
  sum: string;
  /** When it was last changed, in milliseconds. Only counts if both devices changed the same thing. */
  at: number;
  unit: Unit;
}
/** The places on this device. */
export interface Store {
  read(): Promise<Map<Key, Entry>>;
  /** Writes it, but only if what is there still has the sum `was`, or if nothing is there and `was` is empty. */
  put(key: Key, unit: Unit, was: string): Promise<void>;
  /** Gives a note another path. Links to it keep working. */
  move(from: Key, to: NoteUnit): Promise<boolean>;
  /** Puts it in the trash. */
  remove(key: Key): Promise<void>;
}

/** A device to sync with. */
interface Partner {
  name: string;
  last: number;
  base: Record<Key, Base>;
}
export interface Memory {
  /** This vault on this device. */
  device: string;
  partners: Record<string, Partner>;
  /** What was deleted here, and when. */
  gone: Record<Key, number>;
  /** What was here when it was last synced, to tell a deleted place from any other note. */
  had: Key[];
  /** When the lists or categories were last changed here. */
  setupAt: number;
}
const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join("");
export function readMemory(saved: unknown): Memory {
  const m = saved as Partial<Memory> | null;
  const known = m && typeof m === "object" && typeof m.device === "string";
  return { device: known ? m.device! : newId(), partners: (known && m.partners) || {}, gone: (known && m.gone) || {}, had: (known && m.had) || [], setupAt: (known && m.setupAt) || 0 };
}

export type SyncState = "absent" | "off" | "asked" | "waiting" | "syncing" | "synced" | "failed";
export interface Device extends Peer {
  state: SyncState;
  last: number;
  /** Places that can't be the same on both, because another note there has the name. */
  left: number;
}

interface Session extends Peer {
  /** The vault over there, once it said hello. */
  device: string;
  wants: boolean;
  /** Whether we last said that we want to sync. */
  told: boolean;
  running: boolean;
  again: boolean;
  failed: boolean;
  agreed: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Sum over everything here, when a round last looked. */
  seen: string;
  /** What was different in the last round. If it is the same again, trying once more doesn't help. */
  tried: string;
  rounds: number;
  left: number;
  plan: Plan | null;
}
interface Plan {
  theirs: Map<Key, [sum: string, at: number]>;
  take: Key[];
  sendOver: Key[];
  removeHere: Key[];
  removeThere: Key[];
}

const GIVE_UP = 60_000;
const YEAR = 366 * 24 * 3600_000;
const MOST_ROUNDS = 6;
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const totalOf = (all: Map<Key, Entry>): string => [...all].map(([k, e]) => `${k} ${e.sum}`).sort().join("\n");

/**
 * Keeps places the same on two devices. The one with the smaller device id leads: it compares, merges and says what to
 * change, and the other one follows. So the two never decide about the same thing at once.
 *
 * follower → `index` → leader → `want` → follower → `give` → leader → `apply` → follower → `index` … → leader → `same`
 */
export class Sync {
  private sessions = new Map<string, Session>();
  private work: Promise<unknown> = Promise.resolve();
  private wire: Wire;

  constructor(
    private store: Store,
    readonly memory: Memory,
    private send: (message: unknown, to: string) => void,
    private hooks: {
      changed(): void;
      save(): void;
      /** Another device turned on syncing with this one. */
      asked(from: Peer): void;
    },
    private patience = GIVE_UP
  ) {
    this.wire = new Wire(send, (kind, data, from) => this.data(kind, data, from), (kind, from) => this.accepts(kind, from));
    const old = Date.now() - YEAR;
    for (const [k, at] of Object.entries(memory.gone)) if (at < old) delete memory.gone[k];
  }

  // Devices

  get devices(): Device[] {
    return [...this.sessions.values()].map((s) => ({ id: s.id, name: s.name, state: this.stateOf(s), last: this.partner(s)?.last ?? 0, left: s.left }));
  }
  /** Devices that syncing is turned on for, but that aren't here at the moment. */
  get away(): { key: string; name: string; last: number }[] {
    const here = new Set([...this.sessions.values()].map((s) => this.key(s)));
    return Object.entries(this.memory.partners).filter(([k]) => !here.has(k)).map(([key, p]) => ({ key, name: p.name, last: p.last }));
  }
  private stateOf(s: Session): SyncState {
    if (!s.device) return "absent";
    if (!this.partner(s)) return s.wants ? "asked" : "off";
    if (!s.wants) return "waiting";
    return s.failed ? "failed" : s.running || !s.agreed ? "syncing" : "synced";
  }
  /** LAN Link's id proves which device it is, and the other one tells vaults on it apart. */
  private key(s: Session): string {
    return `${s.id}/${s.device}`;
  }
  private partner(s: Session): Partner | undefined {
    return s.device ? this.memory.partners[this.key(s)] : undefined;
  }

  setPeers(peers: Peer[]): void {
    for (const [id, s] of this.sessions) {
      if (peers.some((p) => p.id === id)) continue;
      clearTimeout(s.timer);
      this.sessions.delete(id);
      this.wire.drop(id);
    }
    for (const p of peers) {
      const known = this.sessions.get(p.id);
      if (known) known.name = p.name;
      else {
        this.sessions.set(p.id, { id: p.id, name: p.name, device: "", wants: false, told: false, running: false, again: false, failed: false, agreed: false, timer: undefined, seen: "", tried: "", rounds: 0, left: 0, plan: null });
        this.hello(p.id, "hello");
      }
    }
    this.hooks.changed();
  }
  stop(): void {
    this.setPeers([]);
  }

  private say(to: string, message: Record<string, unknown>): boolean {
    try {
      this.send({ v: 1, ...message }, to);
      return true;
    } catch {
      return false;
    }
  }
  private hello(to: string, type: "hello" | "welcome"): void {
    const s = this.sessions.get(to);
    if (!s) return;
    s.told = !!this.partner(s);
    this.say(to, { type, device: this.memory.device, sync: s.told });
  }

  /** Turns syncing with a device on or off. It starts once both have turned it on. */
  setSync(peer: string, on: boolean): void {
    const s = this.sessions.get(peer);
    if (!s?.device) return;
    if (on) this.memory.partners[this.key(s)] ??= { name: s.name, last: 0, base: {} };
    else delete this.memory.partners[this.key(s)];
    this.end(s);
    this.hooks.save();
    this.hello(peer, "hello");
    if (on) this.start(s);
    this.hooks.changed();
  }
  forget(key: string): void {
    delete this.memory.partners[key];
    this.hooks.save();
    this.hooks.changed();
  }
  syncNow(): void {
    for (const s of this.sessions.values()) this.start(s);
  }

  receive(data: unknown, from?: Peer): void {
    if (!isObject(data) || data.v !== 1 || typeof data.type !== "string" || !from) return;
    if (!this.sessions.has(from.id)) this.setPeers([...[...this.sessions.values()].map(({ id, name }) => ({ id, name })), from]);
    const s = this.sessions.get(from.id)!;
    if (data.type === "ask") return this.start(s);
    if (data.type !== "hello" && data.type !== "welcome") return void this.wire.message(data, s.id);
    // LAN Link's demo sends everything back, so this would be us.
    if (typeof data.device !== "string" || !/^[a-z0-9]{6,40}$/.test(data.device) || data.device === this.memory.device) return;
    const asks = data.sync === true && !s.wants;
    if (s.device !== data.device || data.sync !== true) this.end(s);
    s.device = data.device;
    s.wants = data.sync === true;
    const partner = this.partner(s);
    if (partner) partner.name = s.name;
    // Only now we know which vault this is, and so whether we sync with it. That can differ from what we said first.
    if (data.type === "hello") this.hello(s.id, "welcome");
    else if (s.told !== !!partner) this.hello(s.id, "hello");
    if (asks && !partner) this.hooks.asked({ id: s.id, name: s.name });
    this.start(s);
    this.hooks.changed();
  }

  // Rounds

  private leads(s: Session): boolean {
    return this.memory.device < s.device;
  }
  private syncs(s: Session): boolean {
    return this.sessions.get(s.id) === s && s.wants && !!this.partner(s);
  }

  /** Something may have changed on this device. */
  touch(): void {
    for (const s of this.sessions.values()) {
      if (!this.syncs(s)) continue;
      if (s.running) s.again = true;
      else this.enqueue(s, async () => void (totalOf(await this.store.read()) !== s.seen && this.start(s)));
    }
  }
  /** A note was deleted here, or has another path now. */
  deleted(key: Key): void {
    if (!this.memory.had.includes(key)) return;
    this.memory.gone[key] = Date.now();
    this.hooks.save();
  }

  private start(s: Session): void {
    if (!this.syncs(s)) return;
    if (s.running) return void (s.again = true);
    Object.assign(s, { running: true, failed: false, tried: "", rounds: 0 });
    this.alive(s);
    this.hooks.changed();
    if (this.leads(s)) this.say(s.id, { type: "ask" }) || this.fail(s);
    else this.enqueue(s, () => this.sendIndex(s));
  }
  /** A round that hears nothing for a while has failed. */
  private alive(s: Session): void {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => this.fail(s), this.patience);
  }
  private fail(s: Session): void {
    if (!s.running) return;
    this.finish(s);
    s.failed = true;
    this.hooks.changed();
  }
  private finish(s: Session): void {
    clearTimeout(s.timer);
    s.running = s.failed = false;
    if (!s.again) return;
    s.again = false;
    setTimeout(() => this.touch(), 200);
  }
  private end(s: Session): void {
    clearTimeout(s.timer);
    Object.assign(s, { running: false, failed: false, again: false, agreed: false, seen: "", left: 0, plan: null });
  }
  /** One thing after another, so that two devices can't change the same notes at once. */
  private enqueue(s: Session, run: () => Promise<void>): void {
    this.work = this.work.then(async () => {
      if (!this.syncs(s)) return;
      try {
        await run();
      } catch (e) {
        console.error("My Places: syncing failed", e);
        this.fail(s);
      }
    });
  }
  private pass(s: Session, kind: string, data: unknown): void {
    // Not waited for: the answer can be here before the last confirmation.
    void this.wire.transfer(s.id, kind, data).then((ok) => ok || this.fail(s), () => this.fail(s));
  }

  private accepts(kind: string, from: string): boolean {
    const s = this.sessions.get(from);
    return !!s && this.syncs(s) && (this.leads(s) ? ["index", "give"] : ["want", "apply", "same"]).includes(kind);
  }
  private data(kind: string, data: unknown, from: string): void {
    const s = this.sessions.get(from);
    if (!s || !isObject(data)) return;
    s.running = true;
    this.alive(s);
    if (kind === "index") this.enqueue(s, () => this.compare(s, data));
    if (kind === "want") this.enqueue(s, () => this.give(s, data));
    if (kind === "give") this.enqueue(s, () => this.merge(s, data));
    if (kind === "apply") this.enqueue(s, () => this.apply(s, data));
    if (kind === "same") this.enqueue(s, async () => this.agree(s, Number(data.left) || 0));
  }

  private async read(): Promise<Map<Key, Entry>> {
    const all = await this.store.read();
    // What came back isn't gone.
    for (const k of Object.keys(this.memory.gone)) if (all.has(k)) delete this.memory.gone[k];
    this.memory.had = [...all.keys()];
    return all;
  }

  private async sendIndex(s: Session): Promise<void> {
    const all = await this.read();
    s.seen = totalOf(all);
    this.pass(s, "index", { index: [...all].map(([k, e]) => [k, e.sum, e.at]), gone: Object.keys(this.memory.gone) });
  }

  /** Leader: what is different, and what is needed from the other one to decide. */
  private async compare(s: Session, d: Record<string, unknown>): Promise<void> {
    const mine = await this.read();
    s.seen = totalOf(mine);
    const theirs: Plan["theirs"] = new Map();
    for (const e of Array.isArray(d.index) ? (d.index as unknown[]) : []) if (Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string") theirs.set(e[0], [e[1], Number(e[2]) || 0]);
    const goneThere = new Set(Array.isArray(d.gone) ? (d.gone as unknown[]) : []);
    const { base } = this.partner(s)!;
    const plan: Plan = { theirs, take: [], sendOver: [], removeHere: [], removeThere: [] };
    const different: string[] = [];
    for (const k of new Set([...mine.keys(), ...theirs.keys()])) {
      const [m, t, b] = [mine.get(k)?.sum, theirs.get(k)?.[0], base[k]?.sum];
      if (m !== undefined && m === t) {
        // What is the same now is the new base.
        if (b !== m) base[k] = baseOf(mine.get(k)!.unit);
        continue;
      }
      different.push(`${k} ${m} ${t}`);
      // Only what nobody touched since it was the same goes away.
      if (t === undefined) (goneThere.has(k) && m === b ? plan.removeHere : plan.sendOver).push(k);
      else if (m === undefined) (this.memory.gone[k] !== undefined && t === b ? plan.removeThere : plan.take).push(k);
      else (t === b ? plan.sendOver : plan.take).push(k);
    }
    for (const k of Object.keys(base)) if (!mine.has(k) && !theirs.has(k)) delete base[k];
    const tried = different.sort().join("\n");
    if (!tried || tried === s.tried || ++s.rounds > MOST_ROUNDS) {
      this.pass(s, "same", { left: different.length });
      return this.agree(s, different.length);
    }
    s.tried = tried;
    s.plan = plan;
    if (plan.take.length) this.pass(s, "want", { keys: plan.take });
    else await this.merge(s, {});
  }

  /** Follower: the pieces that the leader asked for. */
  private async give(s: Session, d: Record<string, unknown>): Promise<void> {
    const all = await this.read();
    const keys = Array.isArray(d.keys) ? (d.keys as unknown[]) : [];
    this.pass(s, "give", { units: keys.flatMap((k) => (typeof k === "string" && all.has(k) ? [[k, all.get(k)!.unit]] : [])) });
  }

  /** Leader: changes its own notes, then says what the other one has to change. */
  private async merge(s: Session, d: Record<string, unknown>): Promise<void> {
    const { plan } = s;
    if (!plan) return;
    s.plan = null;
    const { base } = this.partner(s)!;
    const mine = await this.read();
    const over = new Set(plan.sendOver);
    const set: [Key, string, Unit][] = [];
    for (const item of Array.isArray(d.units) ? (d.units as unknown[]) : []) {
      const [k, value] = Array.isArray(item) ? (item as unknown[]) : [];
      if (typeof k !== "string" || !plan.take.includes(k)) continue;
      const theirs = checkUnit(k, value);
      const [sum, at] = plan.theirs.get(k)!;
      // Changed over there in the meantime, so the next round has it.
      if (!theirs || sumOf(theirs) !== sum) continue;
      const now = mine.get(k);
      const result = now && now.sum !== base[k]?.sum ? merge(base[k], now.unit, theirs, at > now.at) : theirs;
      if (sumOf(result) !== now?.sum) set.push([k, now?.sum ?? "", result]);
      if (sumOf(result) !== sum) over.add(k);
    }
    await this.write(set, plan.removeHere.map((k) => [k, base[k]?.sum ?? ""]));
    const after = await this.read();
    this.pass(s, "apply", {
      set: [...over].flatMap((k) => (after.has(k) ? [[k, plan.theirs.get(k)?.[0] ?? "", after.get(k)!.unit]] : [])),
      remove: plan.removeThere.map((k) => [k, plan.theirs.get(k)![0]]),
    });
  }

  /** Follower: does what the leader says, but leaves alone what was changed in the meantime. */
  private async apply(s: Session, d: Record<string, unknown>): Promise<void> {
    const items = (x: unknown): unknown[][] => (Array.isArray(x) ? x.filter((i): i is unknown[] => Array.isArray(i) && typeof i[0] === "string" && typeof i[1] === "string") : []);
    const set = items(d.set).flatMap(([k, was, value]): [Key, string, Unit][] => {
      const unit = checkUnit(k as Key, value);
      return unit ? [[k as Key, was as string, unit]] : [];
    });
    await this.write(set, items(d.remove).map(([k, was]) => [k as Key, was as string]));
    await this.sendIndex(s);
  }

  private async write(set: [Key, string, Unit][], remove: [Key, string][]): Promise<void> {
    const now = await this.read();
    const leaving = new Map(remove.filter(([k, was]) => k !== SETUP && was && now.get(k)?.sum === was).map(([k]) => [k, contentSum(now.get(k)!.unit as NoteUnit)]));
    // First the categories, because the totals of the places depend on them.
    for (const [k, was, unit] of set.sort(([a], [b]) => Number(b === SETUP) - Number(a === SETUP))) {
      if ((now.get(k)?.sum ?? "") !== was) continue;
      try {
        let before = was;
        // The same note under another name was moved. Then links to it can be kept.
        const from = !was && k !== SETUP ? [...leaving].find(([, sum]) => sum === contentSum(unit as NoteUnit))?.[0] : undefined;
        if (from !== undefined && (await this.store.move(from, unit as NoteUnit))) {
          leaving.delete(from);
          before = (await this.store.read()).get(k)?.sum ?? "";
        }
        if (before !== sumOf(unit)) await this.store.put(k, unit, before);
      } catch (e) {
        // Such as a name that this system doesn't allow. All others can still be written.
        console.error(`My Places: couldn't write ${k}`, e);
      }
    }
    for (const k of leaving.keys()) await this.store.remove(k);
  }

  private agree(s: Session, left: number): void {
    const partner = this.partner(s);
    if (partner) (partner.last = Date.now()), (partner.name = s.name);
    s.agreed = true;
    s.left = left;
    this.finish(s);
    this.hooks.save();
    this.hooks.changed();
  }
}
