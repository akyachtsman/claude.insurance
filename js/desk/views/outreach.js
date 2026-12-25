// desk/views/outreach.js — the place for client campaigns, gap notices and
// industry updates. Built separately; this page holds its spot in the menu.
import { deskPage, emptyState } from "./shell.js";

export function renderOutreach() {
  deskPage({ active: "outreach", title: "Outreach" }, [
    emptyState({ title: "Outreach is being built.", text: "Campaigns, missing-cover notices and industry updates for clients will be here." }),
  ]);
}
