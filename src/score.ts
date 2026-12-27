export interface Criterion {
  name: string;
  /** How much it counts, next to the others. */
  weight: number;
}

export interface ScoreRow extends Criterion {
  key: string;
  score: number | null;
  /** Not part of the category, only of this place. */
  own: boolean;
}

export const MAX = 10;
export const PREFIX = "score ";
export const WEIGHTS = "score weights";

export const keyOf = (name: string): string => name.trim().toLowerCase().replace(/[:#[\]{}]/g, "").replace(/\s+/g, " ").trim();

const number = (value: unknown): number | null => {
  const v = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value.trim().replace(",", ".")) : NaN;
  return Number.isFinite(v) ? v : null;
};

/** A score between 0 and 10, or nothing. */
export const readScore = (value: unknown): number | null => {
  const v = number(value);
  return v === null ? null : Math.round(Math.min(MAX, Math.max(0, v)) * 10) / 10;
};

/** The properties "score food", "score service" and so on. */
export function readScores(properties: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, value] of Object.entries(properties)) {
    const key = k.toLowerCase();
    if (!key.startsWith(PREFIX) || key === WEIGHTS) continue;
    const score = readScore(value);
    if (score !== null) out[keyOf(key.slice(PREFIX.length))] = score;
  }
  return out;
}

/** Weights that only this place has, from a list such as ["food 5", "price 0"]. */
export function readWeights(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const entry of Array.isArray(value) ? value : typeof value === "string" ? value.split(";") : []) {
    const m = String(entry).trim().match(/^(.*\S)\s+(\d+(?:[.,]\d+)?)$/);
    if (m) out[keyOf(m[1])] = Math.min(10, number(m[2])!);
  }
  return out;
}

export const writeWeights = (weights: Record<string, number>): string[] => Object.entries(weights).map(([k, w]) => `${k} ${w}`);

const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** The rows of a place's table: those of its category, then its own. A weight of 0 leaves a row out. */
export function scoreRows(criteria: Criterion[], scores: Record<string, number>, weights: Record<string, number>): ScoreRow[] {
  const rows: ScoreRow[] = criteria.map((c) => {
    const key = keyOf(c.name);
    return { name: c.name, key, weight: weights[key] ?? c.weight, score: scores[key] ?? null, own: false };
  });
  const known = new Set(rows.map((r) => r.key));
  for (const key of [...Object.keys(scores), ...Object.keys(weights)]) {
    if (known.has(key)) continue;
    known.add(key);
    rows.push({ name: capital(key), key, weight: weights[key] ?? 1, score: scores[key] ?? null, own: true });
  }
  return rows.filter((r) => r.weight > 0);
}

/** The weighted average of the rows that have a score, with one decimal. */
export function total(rows: ScoreRow[]): number | null {
  const scored = rows.filter((r) => r.score !== null && r.weight > 0);
  const weight = scored.reduce((sum, r) => sum + r.weight, 0);
  return weight ? Math.round((scored.reduce((sum, r) => sum + r.score! * r.weight, 0) / weight) * 10 + 1e-9) / 10 : null;
}

export const formatScore = (score: number | null): string => (score === null ? "–" : score === MAX ? "10" : score.toFixed(1));

/** 0 to 4, for the colour of a score. */
export const grade = (score: number): number => (score >= 8.5 ? 4 : score >= 7 ? 3 : score >= 5.5 ? 2 : score >= 4 ? 1 : 0);
