/** Only what the tested parts need from Obsidian. */
export const answers = new Map<RegExp, { status?: number; text: string }>();
export const asked: { url: string; headers?: Record<string, string>; body?: string; at: number }[] = [];

export async function requestUrl(param: { url: string; headers?: Record<string, string>; body?: string }) {
  asked.push({ ...param, at: Date.now() });
  for (const [pattern, answer] of answers) if (pattern.test(param.url)) return { status: answer.status ?? 200, text: answer.text };
  return { status: 404, text: "" };
}
export const getLanguage = (): string => "en";
export class TFile {
  stat = { mtime: 0, ctime: 0, size: 0 };
  constructor(public path: string) {}
}
export const normalizePath = (path: string): string => path.replace(/^\/+|\/+$/g, "") || "/";
/** JSON is YAML too, and enough to see what is written. */
export const stringifyYaml = (value: object): string => Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}\n`).join("");
export const parseYaml = (text: string): unknown => Object.fromEntries(text.split("\n").filter(Boolean).map((l) => [JSON.parse(l.match(/^"(?:[^"\\]|\\.)*"/)![0]), JSON.parse(l.replace(/^"(?:[^"\\]|\\.)*": /, ""))]));
