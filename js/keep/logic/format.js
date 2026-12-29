// logic/format.js — pure: how money and dates are written, on both sides of the app.

// `usd` shows cents when there are any.
export const usd = (n) => `$${n.toLocaleString("en-US")}`;
export const wholeUsd = (n) => usd(Math.round(n));
// A quote's price is one somebody agrees to, so it keeps its cents: "$99.50 / mo".
export const exactUsd = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const quotedPremium = ({ premium, period }) => `${exactUsd(premium)} / ${period || "yr"}`;

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// The day of a moment, on the reader's calendar: "Jan 5", "Jan 5, 2027" and "January 5, 2027".
const dayAs = (parts) => (at) => new Date(at).toLocaleDateString("en-US", { day: "numeric", ...parts });
export const monthDay = dayAs({ month: "short" });
export const shortDay = dayAs({ month: "short", year: "numeric" });
export const longDay = dayAs({ month: "long", year: "numeric" });
