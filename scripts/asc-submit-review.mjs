// Sends the native iPhone/iPad app's next version to App Review through the App Store Connect API,
// with no Mac and no browser: run by .github/workflows/ios-submit-review.yml, by hand only.
//
// What it does, in order, and where it stops:
//   1. Finds (or creates) the iOS App Store version named by project.yml's MARKETING_VERSION, with
//      RELEASE TYPE MANUAL: Apple's approval never publishes it; someone presses «Release This
//      Version» in App Store Connect. A new version copies the live one's copyright.
//   2. Attaches the TestFlight build (the `build` input, or the newest VALID build of that version).
//      It stops if the build has no export-compliance answer: that answer is a declaration a person
//      makes, so this script never sets it (the app declares it in Info.plist instead).
//   3. Writes «Novedades» (whatsNew) for es-MX from native/ios/WhatsNew.es-MX.txt.
//   4. Checks the App Review details exist (contact, sign-in, notes). It prints only whether each is
//      filled, never a value: the sign-in holds the reviewer account's password.
//   5. Only with SUBMIT=true: puts the version in a review submission and submits it.
// With RELEASE=true it does none of that: it releases the approved version (PENDING_DEVELOPER_RELEASE)
// to the App Store, the API's «Release This Version», and stops. With AUTO_RELEASE=true it only switches
// the version to release automatically once Apple approves it (one version at a time; the default stays manual).
// Anything unexpected stops the run before step 5 with the API's own error.
//
// The key (ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8) is the testflight environment's Admin key
// (docs/SECRETS.md). The JWT is signed here with node:crypto (ES256), so nothing is installed.

import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const API = "https://api.appstoreconnect.apple.com";
const APP_ID = process.env.ASC_APP_ID || "6838949445"; // «Oasis Backstage», com.owtBackstage.app
const LOCALE = "es-MX";
const EDITABLE = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY",
]);

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function env(name) {
  const value = process.env[name];
  if (!value) fail(`${name} is missing (a secret of the testflight environment, docs/SECRETS.md).`);
  return value;
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");

function token() {
  const key = createPrivateKey(env("ASC_KEY_P8"));
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: env("ASC_KEY_ID"), typ: "JWT" }));
  const body = b64url(
    JSON.stringify({ iss: env("ASC_ISSUER_ID"), iat: now, exp: now + 15 * 60, aud: "appstoreconnect-v1" }),
  );
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${b64url(signature)}`;
}

const JWT = token();

async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${JWT}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const errors = (json?.errors ?? []).map((e) => `${e.status} ${e.code}: ${e.title} ${e.detail ?? ""}`.trim());
    return { ok: false, status: res.status, errors };
  }
  return { ok: true, status: res.status, json };
}

async function must(method, path, body, what) {
  const r = await api(method, path, body);
  if (!r.ok) fail(`${what} failed (HTTP ${r.status}): ${r.errors.join(" | ") || "no detail"}`);
  return r.json;
}

function marketingVersion() {
  const yml = readFileSync(new URL("../native/ios/project.yml", import.meta.url), "utf8");
  const m = yml.match(/MARKETING_VERSION:\s*"?([0-9.]+)"?/);
  if (!m) fail("MARKETING_VERSION not found in native/ios/project.yml.");
  return m[1];
}

const VERSION = process.env.VERSION || marketingVersion();
const BUILD = (process.env.BUILD || "").trim();
const SUBMIT = process.env.SUBMIT === "true";
const WHATS_NEW = readFileSync(new URL("../native/ios/WhatsNew.es-MX.txt", import.meta.url), "utf8").trim();
if (!WHATS_NEW) fail("native/ios/WhatsNew.es-MX.txt is empty.");
if (WHATS_NEW.length > 4000) fail("Novedades are longer than Apple's 4000 characters.");

console.log(`App ${APP_ID} · version ${VERSION} · build ${BUILD || "(newest valid)"} · submit: ${SUBMIT}`);

// 1. The version.
const versions = await must(
  "GET",
  `/v1/apps/${APP_ID}/appStoreVersions?filter[platform]=IOS&limit=50`,
  null,
  "Listing the app's versions",
);
for (const v of versions.data) {
  console.log(`  existing: ${v.attributes.versionString} · ${v.attributes.appStoreState}`);
}
let version = versions.data.find((v) => v.attributes.versionString === VERSION);
const live = versions.data.find((v) => v.attributes.appStoreState === "READY_FOR_SALE");

// AUTO_RELEASE=true: switch the version to «release automatically after approval» and do nothing else.
// Allowed by Apple while the version is waiting for or in review; the build and the submission stay as they are.
if (process.env.AUTO_RELEASE === "true") {
  if (!version) fail(`There is no version ${VERSION}.`);
  const state = version.attributes.appStoreState;
  await must(
    "PATCH",
    `/v1/appStoreVersions/${version.id}`,
    { data: { type: "appStoreVersions", id: version.id, attributes: { releaseType: "AFTER_APPROVAL" } } },
    `Setting version ${VERSION} («${state}») to release after approval`,
  );
  const after = await must("GET", `/v1/appStoreVersions/${version.id}`, null, "Reading the version back");
  console.log(
    `Version ${VERSION} is «${after.data.attributes.appStoreState}», release type «${after.data.attributes.releaseType}».`,
  );
  process.exit(0);
}

// RELEASE=true: publish an approved version («Release This Version») and do nothing else.
if (process.env.RELEASE === "true") {
  if (!version) fail(`There is no version ${VERSION} to release.`);
  const state = version.attributes.appStoreState;
  if (state !== "PENDING_DEVELOPER_RELEASE") {
    fail(`Version ${VERSION} is «${state}»; only an approved version waiting for release can be released.`);
  }
  await must(
    "POST",
    "/v1/appStoreVersionReleaseRequests",
    {
      data: {
        type: "appStoreVersionReleaseRequests",
        relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: version.id } } },
      },
    },
    `Releasing version ${VERSION}`,
  );
  const released = await must("GET", `/v1/appStoreVersions/${version.id}`, null, "Reading the version back");
  console.log(`Released. Version ${VERSION} is now «${released.data.attributes.appStoreState}».`);
  process.exit(0);
}
if (!version) {
  const attributes = { platform: "IOS", versionString: VERSION, releaseType: "MANUAL" };
  if (live?.attributes.copyright) attributes.copyright = live.attributes.copyright;
  const created = await must(
    "POST",
    "/v1/appStoreVersions",
    { data: { type: "appStoreVersions", attributes, relationships: { app: { data: { type: "apps", id: APP_ID } } } } },
    `Creating version ${VERSION}`,
  );
  version = created.data;
  console.log(`Created version ${VERSION} (manual release).`);
} else {
  const state = version.attributes.appStoreState;
  if (!EDITABLE.has(state)) fail(`Version ${VERSION} is already «${state}»: nothing to send.`);
  const attributes = { releaseType: "MANUAL" };
  if (!version.attributes.copyright && live?.attributes.copyright) attributes.copyright = live.attributes.copyright;
  await must(
    "PATCH",
    `/v1/appStoreVersions/${version.id}`,
    { data: { type: "appStoreVersions", id: version.id, attributes } },
    "Setting manual release",
  );
  console.log(`Version ${VERSION} exists («${state}»); release set to manual.`);
}

// 2. The build.
const buildQuery = new URLSearchParams({
  "filter[app]": APP_ID,
  "filter[preReleaseVersion.version]": VERSION,
  "filter[preReleaseVersion.platform]": "IOS",
  sort: "-uploadedDate",
  limit: "20",
});
if (BUILD) buildQuery.set("filter[version]", BUILD);
const builds = await must("GET", `/v1/builds?${buildQuery}`, null, "Listing builds");
// Never the build with the hidden voice test (docs/VOICE_PROBE.md): its number ends in a third «.9» and Apple marks it
// internal only.
const ships = (b) => b.attributes.buildAudienceType !== "INTERNAL_ONLY" && !/^\d+\.\d+\.9$/.test(b.attributes.version);
const build = builds.data.find((b) => b.attributes.processingState === "VALID" && !b.attributes.expired && ships(b));
if (!build) fail(`No valid, unexpired build ${BUILD || ""} of version ${VERSION} in App Store Connect.`);
if (build.attributes.usesNonExemptEncryption === null || build.attributes.usesNonExemptEncryption === undefined) {
  fail(`Build ${build.attributes.version} has no export-compliance answer; a person has to give it in App Store Connect.`);
}
await must(
  "PATCH",
  `/v1/appStoreVersions/${version.id}/relationships/build`,
  { data: { type: "builds", id: build.id } },
  `Attaching build ${build.attributes.version}`,
);
console.log(`Build ${build.attributes.version} attached.`);

// 3. Novedades.
const locs = await must(
  "GET",
  `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`,
  null,
  "Reading the version's languages",
);
for (const l of locs.data) {
  const a = l.attributes;
  console.log(
    `  ${a.locale}: description ${a.description ? a.description.length : 0} chars, keywords ${a.keywords ? "yes" : "no"}, support URL ${a.supportUrl ? "yes" : "no"}`,
  );
}
const loc = locs.data.find((l) => l.attributes.locale === LOCALE);
if (!loc) fail(`The version has no ${LOCALE} language.`);
await must(
  "PATCH",
  `/v1/appStoreVersionLocalizations/${loc.id}`,
  { data: { type: "appStoreVersionLocalizations", id: loc.id, attributes: { whatsNew: WHATS_NEW } } },
  "Writing Novedades",
);
console.log(`Novedades written for ${LOCALE} (${WHATS_NEW.length} chars).`);

// 4. App Review details: printed as filled or not, never their values.
const detail = await api("GET", `/v1/appStoreVersions/${version.id}/appStoreReviewDetail`);
if (!detail.ok || !detail.json?.data) {
  fail("The version has no App Review details (contact, sign-in, notes); fill them in App Store Connect.");
}
const d = detail.json.data.attributes;
const filled = (x) => (x ? "filled" : "EMPTY");
console.log(
  `App Review: contact name ${filled(d.contactFirstName && d.contactLastName)}, phone ${filled(d.contactPhone)}, email ${filled(d.contactEmail)}, sign-in required ${d.demoAccountRequired ? "yes" : "no"}, user ${filled(d.demoAccountName)}, password ${filled(d.demoAccountPassword)}, notes ${d.notes ? d.notes.length : 0} chars`,
);
if (!d.contactFirstName || !d.contactLastName || !d.contactPhone || !d.contactEmail) {
  fail("The App Review contact is incomplete.");
}
if (d.demoAccountRequired && (!d.demoAccountName || !d.demoAccountPassword)) {
  fail("Sign-in is required but the reviewer account is incomplete.");
}

if (!SUBMIT) {
  console.log("Dry run: everything above is saved; nothing was sent to App Review. Run again with «submit» ticked.");
  process.exit(0);
}

// 5. Submit.
let submissionId;
const created = await api("POST", "/v1/reviewSubmissions", {
  data: {
    type: "reviewSubmissions",
    attributes: { platform: "IOS" },
    relationships: { app: { data: { type: "apps", id: APP_ID } } },
  },
});
if (created.ok) {
  submissionId = created.json.data.id;
} else {
  // An unsubmitted draft submission may already exist (e.g. from App Store Connect): reuse it.
  const open = await must(
    "GET",
    `/v1/reviewSubmissions?filter[app]=${APP_ID}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW`,
    null,
    "Finding an open review submission",
  );
  if (!open.data.length) fail(`Creating a review submission failed: ${created.errors.join(" | ")}`);
  submissionId = open.data[0].id;
}
const item = await api("POST", "/v1/reviewSubmissionItems", {
  data: {
    type: "reviewSubmissionItems",
    relationships: {
      reviewSubmission: { data: { type: "reviewSubmissions", id: submissionId } },
      appStoreVersion: { data: { type: "appStoreVersions", id: version.id } },
    },
  },
});
if (!item.ok && !item.errors.some((e) => /already/i.test(e))) {
  fail(`Adding version ${VERSION} to the submission failed: ${item.errors.join(" | ")}`);
}
await must(
  "PATCH",
  `/v1/reviewSubmissions/${submissionId}`,
  { data: { type: "reviewSubmissions", id: submissionId, attributes: { submitted: true } } },
  "Submitting for review",
);
const after = await must("GET", `/v1/appStoreVersions/${version.id}`, null, "Reading the version back");
console.log(`Submitted. Version ${VERSION} is now «${after.data.attributes.appStoreState}».`);
