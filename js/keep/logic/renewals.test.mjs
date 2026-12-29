import { test } from "node:test";
import assert from "node:assert/strict";
import { renewalMonths, renewalsCalendar, renewalDate, monthKey } from "./renewals.js";

const today = new Date(2026, 11, 25, 23, 30);
const row = (over, asset = "Home") => ({ policy: { id: "p1", line: "Homeowners (HO-3)", status: "active", premiumAmount: 1200, premiumPeriod: "yr", ...over }, asset: { name: asset }, entity: { name: "Me" } });

test("twelve months start with this one and carry count and premium", () => {
  const m = renewalMonths([
    row({ renewalInDays: 3 }), row({ renewalInDays: 10 }), row({ renewalInDays: 12, premiumAmount: 100, premiumPeriod: "mo" }),
    row({ renewalInDays: 11, premiumAmount: null }), row({ renewalInDays: 400 }), row({ renewalInDays: -3 }), row({ renewalInDays: 20, status: "cancelled" }),
  ], today);
  assert.equal(m.length, 12);
  assert.deepEqual([m[0].key, m[0].rows.length, m[0].premium], ["2026-12", 1, 1200]);
  assert.deepEqual([m[1].key, m[1].rows.length, m[1].premium, m[1].unpriced], ["2027-01", 3, 2400, 1]);
  assert.equal(m[11].key, "2027-11");
  assert.equal(m.reduce((s, x) => s + x.rows.length, 0), 4, "past, cancelled and beyond a year are left out");
});

test("a renewal date is a calendar day, whatever the time now", () => {
  assert.equal(monthKey(renewalDate({ renewalInDays: 6 }, today)), "2026-12");
  assert.equal(monthKey(renewalDate({ renewalInDays: 7 }, today)), "2027-01");
  // Read yesterday, downloaded today: the date on file, not one day later.
  const ics = renewalsCalendar([row({ renewalInDays: 8, renewalDate: "2027-01-01" })], today);
  assert.match(ics, /UID:p1-20270101@harborline\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270101\r\nDTEND;VALUE=DATE:20270102\r\n/);
});

test("the calendar file has one all-day event per renewal, with alerts", () => {
  const ics = renewalsCalendar([row({ renewalInDays: 7, carrier: "Smith, Jones; Co", number: "A-1" }, "Beach house"), row({ renewalInDays: -1 })], today, [30]);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(ics, /\r\nDTSTART;VALUE=DATE:20270101\r\nDTEND;VALUE=DATE:20270102\r\n/);
  assert.match(ics, /SUMMARY:Homeowners \(HO-3\) renews: Beach house/);
  assert.match(ics, /DESCRIPTION:Smith\\, Jones\\; Co\\nPolicy A-1\\nMe/);
  assert.match(renewalsCalendar([row({ renewalInDays: 7, carrier: "A\rATTACH:x" })], today), /DESCRIPTION:A\\nATTACH:x/);
  assert.match(ics, /TRIGGER:-P30D/);
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
});

test("long lines fold at 75 bytes and unfold to the same text", () => {
  const name = "Maison à la plage ".repeat(8).trim();
  const ics = renewalsCalendar([row({ renewalInDays: 7 }, name)], today);
  for (const line of ics.split("\r\n")) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  assert.ok(ics.replace(/\r\n /g, "").includes(name));
});

test("by default the calendar warns a month and a week ahead, and the months carry their names", () => {
  const ics = renewalsCalendar([row({ renewalInDays: 7 })], today);
  assert.deepEqual(ics.match(/TRIGGER:-P\d+D/g), ["TRIGGER:-P30D", "TRIGGER:-P7D"]);
  assert.match(ics, /DTSTAMP:\d{8}T\d{6}Z\r\n/);
  assert.match(ics, /\r\nDESCRIPTION:Me\r\n/, "no blank line for an insurer or a number that is not on file");
  assert.deepEqual(renewalMonths([], today).slice(0, 3).map((m) => [m.name, m.short, m.year]), [["December", "Dec", 2026], ["January", "Jan", 2027], ["February", "Feb", 2027]]);
});

test("the last day of a long month does not skip a short one", () => {
  assert.deepEqual(renewalMonths([], new Date(2027, 0, 31)).slice(0, 3).map((m) => m.key), ["2027-01", "2027-02", "2027-03"]);
});

test("a date on file with a time after it is still that day", () => {
  assert.equal(monthKey(renewalDate({ renewalDate: "2027-03-31T00:00:00Z" }, today)), "2027-03");
});
