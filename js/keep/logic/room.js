// keep/logic/room.js — why the database refused a save, where that is not the connection:
// the limits of private.check_room (20261229172229_room_limits.sql). Unit-tested.
const FULL = {
  enhancement_requests: "You have reached the limit on requests for one day. Try again tomorrow, or call your broker.",
  request_messages: "You have reached the limit on messages for one day. Try again tomorrow.",
  entities: "There is no room for more entities. Delete one you no longer need, or ask your broker.",
  assets: "There is no room for more assets. Delete one you no longer need, or ask your broker.",
  entity_relationships: "There is no room for more owners. Remove one you no longer need, or ask your broker.",
  desk_companies: "Your list has no room for more companies. Remove one first.",
  desk_underwriters: "Your list has no room for more underwriters. Remove one first.",
};

// → the words for the form, or undefined for any other failure, which the form words itself.
export function refusal(error, table) {
  if (error?.code === "54000") return FULL[table];
  if (error?.code === "22001") return "That is too long to save. Shorten it and try again.";
  return undefined;
}
// A file's limits, 50 on one request and 100 a day, are a row policy, so its refusal gives no reason.
export const fileRefusal = (error) => (/row-level security/i.test(error?.message || "")
  ? "No more files can be sent on this request today. Send your message without the file, or try again tomorrow." : undefined);
