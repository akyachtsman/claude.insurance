// asset-meta.test.mjs — unit tests for the asset-type lookup.
// Run: node --test js/keep/logic/asset-meta.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { ASSET_META, assetMeta } from "./asset-meta.js";

test("assetMeta returns the type's own entry", () => {
  for (const type of Object.keys(ASSET_META)) assert.equal(assetMeta(type), ASSET_META[type]);
});

test("assetMeta falls back to 'other' for an unknown, missing or inherited key", () => {
  for (const type of ["spaceship", undefined, null, "", "toString", "__proto__"]) {
    assert.equal(assetMeta(type), ASSET_META.other, String(type));
  }
});
