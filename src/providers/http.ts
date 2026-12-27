import { requestUrl } from "obsidian";
import { S } from "../strings";

/** Only the plugin and its version. The free servers ask for this. */
let agent = "obsidian-my-places";
export const setVersion = (version: string): void => void (agent = `obsidian-my-places/${version}`);

export class HttpError extends Error {
  constructor(readonly status: number) {
    super(status === 429 ? S.errors.tooMany : status === 401 || status === 403 ? S.errors.refused(status) : S.errors.status(status));
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** Milliseconds between two requests. Nominatim's rules allow one a second. */
const GAPS: [RegExp, number][] = [
  [/nominatim/, 1100],
  [/overpass/, 2000],
];
const DEFAULT_GAP = 150;
const queues = new Map<string, Promise<unknown>>();

/** One request after the other for each server, with a pause between them. */
function inTurn<T>(host: string, slow: boolean, job: () => Promise<T>): Promise<T> {
  const gap = slow ? 1100 : (GAPS.find(([pattern]) => pattern.test(host))?.[1] ?? DEFAULT_GAP);
  const before = queues.get(host) ?? Promise.resolve();
  const run = before.then(job);
  queues.set(host, run.catch(() => undefined).then(() => wait(gap)));
  return run;
}

const answers = new Map<string, string>();

export interface Ask {
  body?: string;
  language?: string;
  timeout?: number;
  /** For a server with strict limits under an address of its own. */
  slow?: boolean;
  /** Someone who has typed on doesn't need the answer any more. */
  stale?: () => boolean;
}

/** requestUrl instead of fetch: it can say who is asking, and works the same on phones. The same question is only asked once. */
export async function getText(url: string, ask: Ask = {}): Promise<string> {
  const id = `${url}\n${ask.language ?? ""}\n${ask.body ?? ""}`;
  const known = answers.get(id);
  if (known !== undefined) return known;
  if (navigator.onLine === false) throw new Error(S.errors.offline);
  return inTurn(new URL(url).host, !!ask.slow, async () => {
    if (ask.stale?.()) throw new Error("stale");
    let timer = 0;
    const late = new Promise<never>((_, reject) => (timer = window.setTimeout(() => reject(new Error(S.errors.timeout)), ask.timeout ?? 12_000)));
    try {
      const headers: Record<string, string> = { "User-Agent": agent };
      if (ask.language) headers["Accept-Language"] = ask.language;
      const res = await Promise.race([
        requestUrl({ url, headers, throw: false, ...(ask.body === undefined ? {} : { method: "POST", body: ask.body, contentType: "application/x-www-form-urlencoded" }) }).catch((e: Error) => {
          throw /net::|network|internet/i.test(e.message) ? new Error(S.errors.offline) : e;
        }),
        late,
      ]);
      if (res.status >= 400) throw new HttpError(res.status);
      if (answers.size > 200) answers.clear();
      answers.set(id, res.text);
      return res.text;
    } finally {
      window.clearTimeout(timer);
    }
  });
}

export async function getJson<T>(url: string, ask?: Ask): Promise<T> {
  const text = await getText(url, ask);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(S.errors.unexpected);
  }
}

/** An address from the settings, or the public one, without a slash at the end. */
export const server = (own: string, fallback: string): string => (/^https?:\/\//.test(own.trim()) ? own.trim() : fallback).replace(/\/+$/, "");
