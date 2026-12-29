// keep/logic/asset-meta.js — asset-type presentation vocabulary (icon, colour,
// label) for the app. Pure data, no DOM. docs/data-model.md names this the
// canonical source for asset-type labels.
//
// On the render path of every page, the public site included, so nothing else belongs here:
// there is no build step to drop what a page does not use.
export const ASSET_META = {
  home: { cic: "home", icon: "home", label: "Home" },
  auto: { cic: "auto", icon: "auto", label: "Vehicle" },
  watercraft: { cic: "boat", icon: "boat", label: "Watercraft" },
  valuables: { cic: "gem", icon: "gem", label: "Valuables" },
  "commercial-space": { cic: "cp", icon: "commercial-property", label: "Commercial space" },
  "commercial-auto": { cic: "auto", icon: "commercial-auto", label: "Commercial auto" },
  business: { cic: "cp", icon: "briefcase", label: "Business" },
  // "other" covers land/vacant lots and any miscellaneous asset (see ASSET_GROUPS
  // in views/assets.js). Kept in sync so these render an icon/colour instead of crashing.
  other: { cic: "home", icon: "shield", label: "Other" },
};

// The presentation for an asset type, falling back to `other` for a type this
// map does not know. `other` is the neutral marker every caller already used as
// its own inline fallback (home tile colour, shield icon, label "Other"), so
// they now share it instead of restating it. hasOwnProperty, not a bare lookup:
// `type` comes from a database row, and ASSET_META["constructor"] is truthy.
export function assetMeta(type) {
  return Object.prototype.hasOwnProperty.call(ASSET_META, type) ? ASSET_META[type] : ASSET_META.other;
}
