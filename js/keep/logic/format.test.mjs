import { test } from "node:test";
import assert from "node:assert/strict";
import { longDay, monthDay, shortDay, usd, wholeUsd } from "./format.js";

test("money keeps its cents and groups its thousands", () => {
  assert.equal(usd(2500000), "$2,500,000");
  assert.equal(usd(1234.5), "$1,234.5");
  assert.equal(usd(0), "$0");
  assert.equal(wholeUsd(1234.5), "$1,235");
});

test("a day is written short or long, from a Date, a time or a stamp", () => {
  const at = new Date(2027, 0, 5, 12);
  assert.equal(monthDay(at), "Jan 5");
  assert.equal(shortDay(at), "Jan 5, 2027");
  assert.equal(longDay(at.getTime()), "January 5, 2027");
  assert.equal(longDay(at.toISOString()), "January 5, 2027");
});
