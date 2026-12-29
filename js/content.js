// content.js — small fetch-once loader/cache for content/*.json.

const cache = {};

async function load(name) {
  if (cache[name]) return cache[name];
  const res = await fetch(`content/${name}.json`);
  if (!res.ok) throw new Error(`failed to load content/${name}.json: ${res.status}`);
  cache[name] = await res.json();
  return cache[name];
}

export function getCoverage() {
  return load("coverage");
}

// The sample underwriter directory behind the broker desk (js/desk/).
export function getMarkets() {
  return load("markets");
}

export function getQuestionnaire() {
  return load("questionnaire");
}

// The broker's settings for the public pages. The database client is most of their
// download, so it comes on its own; without it, the settings the app ships with.
export const getRules = () => import("./supabase.js").then((m) => m.fetchRules(), () => load("rule-defaults"));

// The broker's outreach message library (js/desk/).
export function getOutreachMessages() {
  return load("outreach-messages");
}

// The industry updates shown at #/keep/updates.
export function getBriefings() {
  return load("briefings");
}

// What each listed kind of asset can be insured for, and each state's own list of it
// (js/keep/logic/coverage-details.js). `type` is an asset type, `state` a code.
export function getCoverageParameters() {
  return load("coverage-parameters");
}
export function getCoveragePanel(type, state) {
  return load(`coverage-panels/${type}-${state.toLowerCase()}`);
}

// Find a topic by id across sections; returns { section, topic } or null.
export function findTopic(data, id) {
  for (const section of data.sections) {
    const topic = section.topics.find((t) => t.id === id);
    if (topic) return { section, topic };
  }
  return null;
}

export function getSection(data, id) {
  return data.sections.find((s) => s.id === id) || null;
}

// First sentence of a definition — a compact card blurb without new content.
export function firstSentence(text) {
  if (!text) return "";
  const match = text.match(/^.*?[.!?](\s|$)/);
  return (match ? match[0] : text).trim();
}
