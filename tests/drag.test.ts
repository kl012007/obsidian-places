import { expect, test } from "vitest";
import { endsOpen } from "../src/drag";

test("a slow drag goes to the nearer end", () => {
  expect(endsOpen(100, 400, 0)).toBe(true);
  expect(endsOpen(300, 400, 0)).toBe(false);
});

test("a flick goes where it points, however short it was", () => {
  expect(endsOpen(30, 400, 0.8)).toBe(false);
  expect(endsOpen(370, 400, -0.8)).toBe(true);
});
