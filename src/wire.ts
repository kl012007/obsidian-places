import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";

export type Send = (message: unknown, to: string) => void;
/** LAN Link takes up to 60 KB at once. The text is base64, so each character is one byte. */
const PART = 45_000;
const MOST_PARTS = 1000;
const LARGEST = 150_000_000;
/** This many parts are on their way at a time, so that a long transfer doesn't fill up the connection. */
const WINDOW = 6;

interface Outgoing {
  to: string;
  kind: string;
  parts: string[];
  next: number;
  done: (ok: boolean) => void;
  timer: number;
}

function toBase64(data: Uint8Array): string {
  let out = "";
  for (let i = 0; i < data.length; i += 0x8000) out += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(out);
}

/** Sends JSON of any size, in parts. Everything that isn't finished when the connection drops is forgotten. */
export class Wire {
  private out = new Map<string, Outgoing>();
  private incoming = new Map<string, { parts: string[]; count: number; kind: string }>();

  constructor(private send: Send, private receive: (kind: string, data: unknown, from: string) => void, private accepts: (kind: string, from: string) => boolean, private patience = 20_000) {}

  /** Resolves to whether all of it arrived. */
  transfer(to: string, kind: string, data: unknown): Promise<boolean> {
    const packed = toBase64(gzipSync(strToU8(JSON.stringify(data))));
    const parts: string[] = [];
    for (let i = 0; i < packed.length; i += PART) parts.push(packed.slice(i, i + PART));
    if (parts.length > MOST_PARTS) return Promise.reject(new Error("This is too large to send."));
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    return new Promise((done) => {
      const o: Outgoing = { to, kind, parts, next: 0, done, timer: 0 };
      this.out.set(id, o);
      this.wait(id, o);
      for (let i = 0; i < WINDOW; i++) this.sendNext(id, o);
    });
  }

  private wait(id: string, o: Outgoing): void {
    clearTimeout(o.timer);
    o.timer = setTimeout(() => this.end(id, false), this.patience) as unknown as number;
  }
  private end(id: string, ok: boolean): void {
    const o = this.out.get(id);
    if (!o) return;
    clearTimeout(o.timer);
    this.out.delete(id);
    o.done(ok);
  }
  private sendNext(id: string, o: Outgoing): void {
    if (o.next >= o.parts.length || !this.out.has(id)) return;
    const part = o.next++;
    try {
      this.send({ v: 1, type: "part", id, kind: o.kind, part: part + 1, parts: o.parts.length, data: o.parts[part] }, o.to);
    } catch {
      this.end(id, false);
    }
  }

  /** Gives back whether the message was for the transfers. */
  message(m: Record<string, unknown>, from: string): boolean {
    if (m.type === "got") {
      const o = this.out.get(String(m.id));
      if (!o || o.to !== from) return true;
      if (m.refused === true) this.end(String(m.id), false);
      else if (m.part === o.parts.length) this.end(String(m.id), true);
      else (this.wait(String(m.id), o), this.sendNext(String(m.id), o));
      return true;
    }
    if (m.type !== "part") return false;
    const { id, kind, part, parts, data } = m as { id: unknown; kind: unknown; part: unknown; parts: unknown; data: unknown };
    if (typeof id !== "string" || typeof kind !== "string" || typeof data !== "string" || !Number.isInteger(part) || !Number.isInteger(parts)) return true;
    const key = `${from} ${id}`;
    let entry = this.incoming.get(key);
    const answer = (extra: object) => {
      try {
        this.send({ v: 1, type: "got", id, part, ...extra }, from);
      } catch {
        // The connection is gone, and the sender knows.
      }
    };
    if (!entry) {
      if (part !== 1) return true;
      if ((parts as number) < 1 || (parts as number) > MOST_PARTS || !this.accepts(kind, from)) return (answer({ refused: true }), true);
      this.incoming.set(key, (entry = { parts: [], count: parts as number, kind }));
    }
    if (part !== entry.parts.length + 1 || data.length > PART) return (this.incoming.delete(key), answer({ refused: true }), true);
    entry.parts.push(data);
    if (entry.parts.length < entry.count) return (answer({}), true);
    this.incoming.delete(key);
    let content: unknown;
    try {
      const packed = Uint8Array.from(atob(entry.parts.join("")), (c) => c.charCodeAt(0));
      // The last four bytes say how large it will be.
      if (new DataView(packed.buffer).getUint32(packed.length - 4, true) > LARGEST) throw new Error("Too large");
      content = JSON.parse(strFromU8(gunzipSync(packed)));
    } catch {
      return (answer({ refused: true }), true);
    }
    answer({});
    this.receive(entry.kind, content, from);
    return true;
  }

  /** The device is gone. */
  drop(peer: string): void {
    for (const [id, o] of [...this.out]) if (o.to === peer) this.end(id, false);
    for (const key of [...this.incoming.keys()]) if (key.startsWith(`${peer} `)) this.incoming.delete(key);
  }
}
