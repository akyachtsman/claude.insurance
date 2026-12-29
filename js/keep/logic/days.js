// logic/days.js — pure: calendar days where the person is. `now` is passed in by tests.

export const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// "2027-01-05" → how many days from today, negative for the past; null for no date.
export function daysFromToday(day, now = new Date()) {
  if (!day) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(`${day}T00:00:00`) - today) / 86400000);
}

// The same for a moment, such as `created_at`. The database writes it in UTC, whose day
// is already tomorrow on a US evening, so it is first put on the reader's own calendar.
export const daysSince = (moment, now = new Date()) => (moment ? daysFromToday(isoDay(new Date(moment)), now) : null);
