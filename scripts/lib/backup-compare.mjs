// Is a restored dataset the same as the backup it came from? (docs/BACKUPS.md, the restore drill.)
//
// Compared as documents, not as text: Sanity gives every written document a new `_rev` and `_updatedAt`,
// and its importer adds a `_type: "reference"` or a `_key` where an old document lacked one. Those four
// are the only differences allowed; anything else is reported.
import { gunzipSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";

/** The documents of an NDJSON buffer, gzipped or not, by id. System documents are left out. */
export function readDocuments(buffer) {
  const text = (buffer[0] === 0x1f && buffer[1] === 0x8b ? gunzipSync(buffer) : buffer).toString("utf8");
  const docs = new Map();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const doc = JSON.parse(line);
    if (typeof doc._id !== "string") throw new Error("a line without an _id");
    if (!doc._id.startsWith("_.")) docs.set(doc._id, doc);
  }
  return docs;
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** `restored` with what the importer added (and `original` never had) taken out again. */
function withoutAdditions(original, restored) {
  if (Array.isArray(original) && Array.isArray(restored)) return restored.map((v, i) => withoutAdditions(original[i], v));
  if (!isObject(original) || !isObject(restored)) return restored;
  const out = {};
  for (const [k, v] of Object.entries(restored)) {
    if (!(k in original) && (k === "_key" || (k === "_type" && v === "reference" && "_ref" in restored))) continue;
    out[k] = withoutAdditions(original[k], v);
  }
  return out;
}

function comparable(doc) {
  const { _rev, _updatedAt, ...rest } = doc;
  return rest;
}

export function compareDocuments(backup, restored) {
  const missing = [];
  const different = [];
  for (const [id, doc] of backup) {
    const got = restored.get(id);
    if (!got) missing.push(id);
    else if (!isDeepStrictEqual(comparable(doc), withoutAdditions(comparable(doc), comparable(got)))) different.push(id);
  }
  const extra = [...restored.keys()].filter((id) => !backup.has(id));
  return { same: backup.size - missing.length - different.length, missing, different, extra };
}
