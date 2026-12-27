import { describe, expect, it } from "vitest";
import { formatScore, grade, readScore, readScores, readWeights, scoreRows, total, writeWeights } from "../src/score";

const criteria = [{ name: "Food", weight: 3 }, { name: "Service", weight: 2 }, { name: "Getting there", weight: 1 }];

describe("scores", () => {
  it("weighs what is filled in", () => {
    expect(total(scoreRows(criteria, { food: 9, service: 6 }, {}))).toBe(7.8);
    expect(total(scoreRows(criteria, { food: 9 }, {}))).toBe(9);
    expect(total(scoreRows(criteria, {}, {}))).toBeNull();
    // A zero is a score.
    expect(total(scoreRows(criteria, { food: 0, service: 5 }, {}))).toBe(2);
  });

  it("uses a place's own weights and rows", () => {
    const rows = scoreRows(criteria, { food: 8, dessert: 10 }, { food: 1, service: 0 });
    expect(rows.map((r) => [r.name, r.weight, r.score, r.own])).toEqual([["Food", 1, 8, false], ["Getting there", 1, null, false], ["Dessert", 1, 10, true]]);
    expect(total(rows)).toBe(9);
  });

  it("reads properties however they were typed", () => {
    expect(readScores({ "score food": 8, "Score Service": "7,5", "score getting there": "12", score: 9, "score weights": ["food 5"], "score view": null, scores: 3 })).toEqual({ food: 8, service: 7.5, "getting there": 10 });
    expect(["", "x", null, -3, "10"].map(readScore)).toEqual([null, null, null, 0, 10]);
  });

  it("reads and writes weights", () => {
    expect(readWeights(["food 5", "getting there 0,5", "nonsense"])).toEqual({ food: 5, "getting there": 0.5 });
    expect(readWeights(writeWeights({ food: 5, "getting there": 0 }))).toEqual({ food: 5, "getting there": 0 });
    expect(readWeights(undefined)).toEqual({});
  });

  it("shows them", () => {
    expect([null, 7, 7.25, 10].map(formatScore)).toEqual(["–", "7.0", "7.3", "10"]);
    expect([2, 4, 6, 7, 9].map(grade)).toEqual([0, 1, 2, 3, 4]);
  });
});
