/** Only what the tested parts need from Obsidian. */
export const answers = new Map<RegExp, { status?: number; text: string }>();
export const asked: { url: string; headers?: Record<string, string>; body?: string; at: number }[] = [];

export async function requestUrl(param: { url: string; headers?: Record<string, string>; body?: string }) {
  asked.push({ ...param, at: Date.now() });
  for (const [pattern, answer] of answers) if (pattern.test(param.url)) return { status: answer.status ?? 200, text: answer.text };
  return { status: 404, text: "" };
}
export const getLanguage = (): string => "en";
