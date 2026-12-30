import { test } from "node:test";
import assert from "node:assert/strict";
import { askedFor, buildPacket, filesOn, openAsks, packetEmail, packetText, toFind, unanswered } from "./packet.js";
import { foldTerms } from "../../keep/logic/terms.js";

const dayText = (d) => (d == null ? "" : `day ${d}`);
const policy = (over = {}) => ({ line: "Homeowners", carrier: "Larkfield Mutual", number: "…1892", namedInsured: "Avery & Sam Harlow", status: "active", effectiveInDays: -100, renewalInDays: 265, premiumAmount: 3420, premiumPeriod: "yr",
  coverages: [{ label: "Dwelling", limit: "$920,000" }, { label: "Personal liability", limit: "$300,000", recommended: "$500,000" }, { label: "Loss of use" }],
  deductibles: [["All-peril", "$5,000"]], endorsements: ["Water backup $10K"], interests: [["Mortgagee", "First Bank, loan 77120"]], ...over });
const asset = (over = {}) => ({ id: "a1", type: "home", name: "Lake house", meta: "Single-family home · Naples, FL", value: 920000, facts: ["Built 1998"], attrs: { uw: { built: 1998, traits: ["coastal"] }, floodZone: true }, policies: [policy()], ...over });
const base = { asset: asset(), entity: { kind: "business", name: "Harlow Rentals LLC", industry: "Rentals" }, client: { name: "Avery Harlow", named: true },
  to: { underwriter: { name: "Sam Castellan", email: "sam@example.com" }, company: { name: "Larkfield", network: "none" } },
  asked: " Flood, $250,000 \n\nHomeowners", start: "Jan 5, 2027", note: "New roof.\nQuote both.", named: true, premiums: true, broker: { name: "Rosa", firm: "Harborline", email: "rosa@example.com" }, prepared: "Dec 28, 2026" };
const textOf = (over) => packetText(buildPacket({ ...base, ...over }, dayText));

test("the packet says what is asked for, the asset, the answers and the policies on file", () => {
  assert.equal(textOf(), `Submission: Lake house
For Sam Castellan, Larkfield
Prepared Dec 28, 2026 by Rosa, Harborline, rosa@example.com

ASKING FOR
- Flood, $250,000
- Homeowners
Cover to start: Jan 5, 2027

New roof.
Quote both.

ABOUT THE ASSET
Client: Avery Harlow
Owned by: Harlow Rentals LLC
Industry: Rentals
Type: Home
Kind: Single-family home · Naples, FL
Estimated value: $920,000
Year built: 1998
In a high-risk flood zone: Yes
Also: Near the coast
On file:
- Built 1998

POLICIES ON FILE

Homeowners, Larkfield Mutual
Status: In force
Term: day -100 to day 265
Named insured: Avery & Sam Harlow
Limits:
- Dwelling: $920,000
- Personal liability: $300,000
Deductibles:
- All-peril: $5,000
Endorsements:
- Water backup $10K
Premium: $3,420 / yr`);
});

test("a policy number, a lender, our advice and our standing with the insurer never go out", () => {
  const all = JSON.stringify(buildPacket(base, dayText));
  for (const secret of ["1892", "First Bank", "77120", "500,000", "none"]) assert.ok(!all.includes(secret), secret);
});

test("without the client's name or the premiums, neither is anywhere in it", () => {
  const all = textOf({ named: false, premiums: false });
  for (const gone of ["Avery", "Harlow", "3,420"]) assert.ok(!all.includes(gone), gone);
});

test("the client's own first entity is not named beside them", () => {
  assert.ok(!textOf({ entity: { kind: "personal", name: "Me" } }).includes("Me\n"));
  assert.ok(!textOf({ client: { name: "Unnamed client", named: false } }).includes("Unnamed"), "a stand-in for a missing name is not a name");
});

test("cover in force comes first; an ended policy says so and a replaced one is left out", () => {
  const { parts } = buildPacket({ ...base, asset: asset({ policies: [
    policy({ line: "Flood", status: "cancelled" }), policy({ line: "Wind", effectiveInDays: 5 }), policy({ line: "Old", replaced: true }),
    policy({ line: "Renewing", renewalInDays: -3, autoRenew: true }), policy({ line: "Home", renewalInDays: null }),
  ] }) }, dayText);
  assert.deepEqual(parts[2].policies.map((p) => [p.title.split(",")[0], p.rows[0][1]]),
    [["Renewing", "Due to have renewed, not confirmed"], ["Home", "Renewal date not on file"], ["Wind", "Cover not started"], ["Flood", "Cancelled"]]);
  const terms = buildPacket({ ...base, asset: asset({ policies: [policy({ renewalInDays: -90 }), policy({ renewalInDays: null }), policy({ line: "Wind", status: "cancelled", premiumAmount: 7777 })] }) }, dayText).parts[2].policies;
  assert.deepEqual(terms.map((p) => p.rows[0][1]), ["Renewal date not on file", "Cancelled"], "last year's term is not a lapse");
  const noStatus = buildPacket({ ...base, asset: asset({ policies: [policy({ renewalInDays: -90 }), policy({ status: null })] }) }, dayText).parts[2].policies;
  assert.deepEqual(noStatus.map((p) => p.rows[0][1]), ["Status not on file"]);
  assert.ok(JSON.stringify(noStatus).includes("3,420"), "it runs, so its premium is a current one");
  const thin = buildPacket({ ...base, asset: asset({ policies: [policy({ line: "Flood", renewalInDays: -200 }), policy({ status: null, renewalInDays: -90 }), policy()] }) }, dayText).parts[2].policies;
  assert.deepEqual(thin.map((p) => p.title.split(",")[0]), ["Homeowners", "Flood"], "an old term with no status is history too");
  assert.ok(!JSON.stringify(terms).includes("7,777"), "a premium nobody pays now");
  assert.equal(buildPacket({ ...base, asset: asset({ policies: [] }) }, dayText).parts[2].text, "No policy on file.");
});

test("asking for starts from gaps and near renewals, or else the cover it has", () => {
  const from = (policies, missing) => askedFor({ asset: asset({ policies }), missing: (missing || []).map((title) => ({ title })) }, dayText);
  assert.equal(from([policy({ renewalInDays: 25 })], ["Flood"]), "Flood\nHomeowners, renews day 25");
  assert.equal(from([policy({ renewalInDays: -3, autoRenew: true })]), "Homeowners, was due to renew day -3");
  assert.equal(from([policy()]), "Homeowners");
  const next = policy({ effectiveInDays: 25, renewalInDays: 390 });
  assert.equal(from([policy({ renewalInDays: 25 }), next], ["Flood"]), "Flood", "its successor is bound");
  assert.equal(from([policy({ renewalInDays: 25 }), next]), "", "nothing is left to ask for");
  assert.equal(from([policy({ renewalInDays: 25 }), policy({ effectiveInDays: -3, renewalInDays: 362 })]), "Homeowners", "its successor is already running");
  assert.equal(from([policy({ line: "Auto", renewalInDays: 25 }), policy({ line: "Auto", effectiveInDays: -200, renewalInDays: 165 })]), "Auto, renews day 25", "a second policy beside it is not its successor");
  assert.equal(from([policy({ line: "Auto", renewalInDays: 25 }), policy({ line: "Auto", effectiveInDays: 200, renewalInDays: 565 })]), "Auto, renews day 25", "it starts long after");
  assert.equal(from([policy({ line: "Auto", renewalInDays: -9 }), policy({ line: "Auto", effectiveInDays: 200, renewalInDays: 565 })]), "Auto, ended day -9", "nothing covers it until then");
  assert.equal(from([policy({ line: "Auto", status: "lapsed", renewalInDays: 100 }), policy({ line: "Auto", effectiveInDays: 5 })]), "", "covered again in days");
  assert.equal(from([policy({ line: "Auto", renewalInDays: 25 }), next]), "Auto, renews day 25", "another line's successor changes nothing");
  assert.equal(from([policy({ renewalInDays: null })]), "Homeowners", "active with no renewal date on file");
  assert.equal(from([policy(), policy({ line: "Windstorm", renewalInDays: 0 })]), "Windstorm, ends day 0", "due today, no automatic renewal");
  assert.equal(from([policy(), policy({ line: "Windstorm", status: "lapsed", renewalInDays: -5 })]), "Windstorm, ended day -5");
  assert.equal(from([policy(), policy({ line: "Windstorm", status: "lapsed", renewalInDays: 100 })]), "Windstorm, no longer in force", "lapsed partway through its term");
  const lake = asset({ attrs: { floodZone: true }, policies: [policy(), policy({ line: "Flood (NFIP)", renewalInDays: -9 })] });
  const lakeAsks = askedFor({ asset: lake, missing: toFind({ asset: lake, settings: {} }) }, dayText);
  assert.deepEqual(lakeAsks.split("\n").filter((l) => /flood/i.test(l)), ["Flood (NFIP), ended day -9"], "said once");
  assert.equal(from([policy(), policy({ renewalInDays: -9 })]), "Homeowners", "it was renewed");
  assert.equal(from([policy({ renewalInDays: null }), policy({ renewalInDays: -9 })]), "Homeowners", "its successor only lacks a date");
  assert.equal(from([policy({ autoRenew: true, renewalInDays: -3 }), policy({ effectiveInDays: 2 })]), "", "its successor is bound");
  const undated = asset({ policies: [policy({ renewalInDays: null })] });
  assert.ok(!toFind({ asset: undated, settings: {} }).some((m) => /dwelling/i.test(m.title)), "on file, only the date is missing");
  for (const thin of [{ renewalInDays: null }, { status: null }]) {
    const held = policy({ coverages: ["Dwelling", "Personal liability", "Personal property"].map((label) => ({ label, limit: "$1" })) });
    const renewed = asset({ attrs: {}, value: 1, policies: [{ ...held, renewalInDays: -9 }, { ...held, ...thin }] });
    assert.ok(!/dwelling|personal|ended/i.test(askedFor({ asset: renewed, missing: toFind({ asset: renewed, settings: {} }) }, dayText)), JSON.stringify(thin));
  }
  assert.equal(from([policy({ renewalInDays: null }), policy({ effectiveInDays: 90, renewalInDays: 455 })]), "Homeowners", "nobody knows when it renews, so nothing is its next term");
  const short = asset({ policies: [policy({ line: "Umbrella", id: "u", status: null, effectiveInDays: -10, renewalInDays: 20 })] });
  assert.equal(askedFor({ asset: short, entity: { assets: [short] } }, dayText), "Umbrella, renews day 20", "not its own successor");
  assert.equal(from([policy({ status: null, renewalInDays: 10 })]), "Homeowners, renews day 10", "no status on file");
  const twice = asset({ attrs: { floodZone: true }, policies: [policy(), policy({ line: "Flood (NFIP)", renewalInDays: -374 }), policy({ line: "Flood (NFIP)", renewalInDays: -9 })] });
  assert.deepEqual(askedFor({ asset: twice, missing: toFind({ asset: twice, settings: {} }) }, dayText).split("\n").filter((l) => /flood/i.test(l)), ["Flood (NFIP), ended day -9"], "two ended terms");
  assert.equal(from([policy({ renewalInDays: -90 })]), "", "ended long ago");
  const umbrella = (over) => policy({ line: "Umbrella", ...over });
  const elsewhere = { assets: [{ policies: [umbrella({ effectiveInDays: 25, renewalInDays: 390 })] }] };
  assert.equal(askedFor({ asset: asset({ policies: [umbrella({ renewalInDays: 25 })] }), entity: elsewhere }, dayText), "", "its successor is filed under another asset");
  assert.equal(from([policy({ status: "cancelled", renewalInDays: 5 })]), "", "an ended policy is not renewing");
});

test("cover bound but not started yet is not asked for again", () => {
  const find = (policies) => { const a = asset({ policies }); return toFind({ asset: a, entity: { assets: [a] }, settings: {} }).filter((m) => /flood/i.test(m.title)); };
  assert.equal(find([policy()]).length, 1);
  assert.deepEqual(find([policy(), policy({ line: "Flood", effectiveInDays: 5 })]), []);
  assert.equal(find([policy(), policy({ line: "Flood", effectiveInDays: 200 })]).length, 1, "not covered for months");
  assert.equal(find([policy(), policy({ line: "Flood", status: "cancelled" })]).length, 1);
});

test("a list typed with its own bullets is not given two", () => {
  assert.match(textOf({ asked: "- Flood\n• Wind\n-5% deductible" }), /ASKING FOR\n- Flood\n- Wind\n- -5% deductible\n/);
});

test("with nothing asked for there is no empty heading", () => {
  const titles = (over) => buildPacket({ ...base, asked: " \n", start: "", note: " ", ...over }, dayText).parts.map((p) => p.title);
  assert.deepEqual(titles(), ["About the asset", "Policies on file"]);
  assert.equal(titles({ note: "New roof." })[0], "Asking for");
});

test("the broker is shown the client's open requests to change cover, and nothing else", () => {
  const requests = [
    { subject: "Raise", status: "requested" }, { subject: "Add", status: "broker_review", kind: "change" }, { subject: "Done", status: "approved" },
    { subject: "Pipe burst", status: "requested", kind: "claim" }, { subject: "Landlord proof", status: "requested", kind: "certificate" },
  ];
  assert.deepEqual(openAsks(requests).map((r) => r.subject), ["Raise", "Add"]);
});

test("what is not on file is listed, and a state in the asset's own words counts as answered", () => {
  assert.deepEqual(unanswered(asset()), ["Year the roof was last replaced", "Floor area (square feet)", "Main building material"]);
  assert.deepEqual(unanswered(asset({ type: "auto", meta: "", facts: [], value: null, attrs: {} })), ["Estimated value", "State", "Model year", "Miles driven a year", "The yes or no questions, such as past claims"]);
  const bare = policy({ coverages: [], endorsements: [], deductibles: [] });
  assert.equal(unanswered(asset({ policies: [bare, policy({ status: "cancelled", coverages: [] })] })).at(-1), "What the Homeowners policy covers");
  // One with a renewal on file is one thing to ask, and the packet carries nothing over.
  const [term] = foldTerms([{ ...bare, id: "now", renews: null }, { ...bare, id: "next", renews: "now", effectiveInDays: 265, renewalInDays: 630 }]);
  assert.equal(unanswered(asset({ policies: [term] })).filter((t) => t.startsWith("What the")).length, 1);
  assert.doesNotMatch(textOf({ asset: asset({ policies: [term] }) }), /Carried over/);
  for (const kept of [{ endorsements: ["Water backup $10K"], deductibles: [] }, { endorsements: [], deductibles: [["All-peril", "$5,000"]] }]) {
    const part = { ...bare, ...kept };
    const [some] = foldTerms([{ ...part, id: "now", renews: null }, { ...part, id: "next", renews: "now", effectiveInDays: 265, renewalInDays: 630 }]);
    assert.match(textOf({ asset: asset({ policies: [some] }) }), /Cover: Carried over/, JSON.stringify(kept));
  }
  const [full] = foldTerms([{ ...policy(), id: "now", renews: null }, { ...policy(), id: "next", renews: "now", effectiveInDays: 265, renewalInDays: 630 }]);
  assert.match(textOf({ asset: asset({ policies: [full] }) }), /Cover: Carried over/);
});

test("the email is addressed and keeps its line breaks; without a good address there is none", () => {
  const href = packetEmail(base), url = new URL(href);
  assert.equal(url.pathname, "sam@example.com");
  assert.equal(url.searchParams.get("subject"), "Submission: Lake house");
  assert.match(url.searchParams.get("body"), /asking for:\r\n\r\n- Flood, \$250,000\r\n- Homeowners\r\n/);
  assert.ok(packetEmail({ ...base, asked: "Flood, high limit\n".repeat(55) }).length < 1000, "a long list stays on the PDF");
  assert.equal(packetEmail({ ...base, to: null }), null);
  assert.equal(packetEmail({ ...base, to: { ...base.to, underwriter: { name: "X", email: "a@b.co?bcc=x@y.co" } } }), null);
});

test("a renewal on file is read as a policy of its own, and an earlier term is left out", () => {
  const terms = (...rows) => foldTerms(rows.map((r, i) => policy({ id: `t${i}`, renews: i ? `t${i - 1}` : null, documents: [{ name: `File ${i}`, filed: true }], ...r })));
  const last = { effectiveInDays: -710, renewalInDays: -345 }, now = { effectiveInDays: -345, renewalInDays: 20 }, next = { effectiveInDays: 20, renewalInDays: 385 };
  const asked = (...rows) => { const a = asset({ policies: terms(...rows) }); return askedFor({ asset: a, entity: { assets: [a] } }, dayText); };
  assert.deepEqual([asked(last, now), asked(last, now, next)], ["Homeowners, renews day 20", ""], "bound, it is not asked for");
  const renewed = asset({ policies: terms(last, now, next) });
  assert.deepEqual(buildPacket({ ...base, asset: renewed }, dayText).parts[2].policies.map((p) => p.rows[1][1]), ["day -345 to day 20", "day 20 to day 385"]);
  const cover = (over) => buildPacket({ ...base, asset: asset({ policies: terms(last, now, { ...next, ...over }) }) }, dayText).parts[2].policies.map((p) => p.rows.filter(([k]) => k === "Cover").length);
  assert.deepEqual([cover({}), cover({ termsCheckedAt: "2026-12-01" })], [[1, 1], [1, 0]], "limits nobody has confirmed for the term are marked");
  assert.deepEqual(filesOn(renewed).map((f) => f.doc.name), ["File 1", "File 2"]);
});
