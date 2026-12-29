// days.test.mjs — run: node --test js/keep/logic/days.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { daysFromToday, daysSince, isoDay } from "./days.js";

// Node reads TZ again when it is set, so each case runs in its own zone.
function inZone(zone, run) {
  const was = process.env.TZ;
  process.env.TZ = zone;
  try { run(); } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
}

test("a request sent on a US evening was sent today, though it is tomorrow in UTC", () => {
  inZone("America/New_York", () => {
    const now = new Date("2026-12-30T01:30:00Z"); // 8:30 PM on Dec 29
    assert.equal(isoDay(now), "2026-12-29");
    assert.equal(daysSince("2026-12-30T01:00:00+00:00", now), 0);
    assert.equal(daysSince("2026-12-29T01:00:00+00:00", now), -1);
  });
});

test("the next morning it was sent yesterday", () => {
  inZone("America/Los_Angeles", () => {
    assert.equal(daysSince("2026-12-29T01:00:00+00:00", new Date("2026-12-29T17:00:00Z")), -1);
  });
});

test("east of UTC an early morning is today too", () => {
  inZone("Asia/Tokyo", () => {
    const now = new Date("2026-12-29T20:00:00Z"); // 5 AM on Dec 30
    assert.equal(daysSince("2026-12-29T19:30:00+00:00", now), 0);
  });
});

test("a date on file counts whole days, across a clock change", () => {
  inZone("America/New_York", () => {
    assert.equal(daysFromToday("2027-04-01", new Date(2027, 2, 1, 23, 59)), 31);
    assert.equal(daysFromToday("2027-03-01", new Date(2027, 2, 1, 23, 59)), 0);
    assert.equal(daysFromToday("2027-02-28", new Date(2027, 2, 1)), -1);
  });
});

test("no date is not today", () => {
  for (const none of [null, undefined, ""]) { assert.equal(daysFromToday(none), null); assert.equal(daysSince(none), null); }
});
