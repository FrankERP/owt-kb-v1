// The member read helpers (plan 2026-12-16-member-private-data §4 I1-I2, §5 R1 steps 1, 12).
// Evaluated with groq-js against a dataset holding one moved member and one not moved, so the
// per-member choice is proven by the engine Sanity runs, not by reading strings.

import { describe, expect, it } from "vitest";
import { evaluate, parse } from "groq-js";

import { teamMembers } from "@/sanity/schemas/worshipTeam";
import {
  MEMBER_FIELDS,
  MEMBER_PHOTO,
  MEMBER_PHOTO_VALUE,
  memberFields,
  memberPrivateId,
  priv,
  privObject,
} from "../memberPrivateGroq";

const MOVED = {
  _id: "m-moved",
  _type: "teamMembers",
  _rev: "stub-rev",
  privateSince: "2026-12-20T00:00:00Z",
  // A leftover the seal has not removed yet: readers must ignore it (I1).
  member_name: "Stale Public Name",
  disabled: true,
};
const MOVED_PROFILE = {
  _id: memberPrivateId("m-moved"),
  _type: "memberPrivate",
  _rev: "profile-rev",
  memberId: "m-moved",
  member_name: "Anel",
  slug: { current: "anel" },
  // `disabled` cleared in the profile: the stale `true` must NOT come back (I2).
  photo: { key: "k".repeat(22), sha256: "a".repeat(64), updatedAt: "2026-12-20T00:00:00Z" },
};
const NOT_MOVED = {
  _id: "m-old",
  _type: "teamMembers",
  _rev: "old-rev",
  member_name: "Beto",
  slug: { current: "beto" },
  disabled: false,
  profilePhoto: { asset: { _ref: "image-abc" } },
  googlePhotoUrl: "https://lh3.googleusercontent.com/beto",
};
const ASSET = { _id: "image-abc", _type: "sanity.imageAsset", url: "https://cdn.sanity.io/images/x/y/abc.jpg" };
const ROLE = {
  _id: "role-1",
  _type: "sunday_role",
  Lead: [{ _type: "reference", _ref: "m-moved", _key: "a" }, { _type: "reference", _ref: "m-old", _key: "b" }],
};
const DATASET = [MOVED, MOVED_PROFILE, NOT_MOVED, ASSET, ROLE];

async function groq(query: string, params: Record<string, unknown> = {}) {
  const value = await evaluate(parse(query), { dataset: DATASET, params });
  return (await value.get()) as unknown;
}

describe("MEMBER_FIELDS", () => {
  it("is exactly the teamMembers schema's member fields", () => {
    const schemaFields = (teamMembers.fields as { name: string }[]).map((f) => f.name).filter((n) => n !== "privateSince");
    expect([...MEMBER_FIELDS]).toEqual(schemaFields);
  });
});

describe("priv()", () => {
  it("reads the profile for a moved member and the document for a not-moved one", async () => {
    const rows = await groq(`*[_type == "teamMembers"] | order(_id asc) { _id, ${memberFields(["member_name", "disabled"])}, "s": ${priv("slug.current")} }`);
    expect(rows).toEqual([
      { _id: "m-moved", member_name: "Anel", disabled: null, s: "anel" },
      { _id: "m-old", member_name: "Beto", disabled: false, s: "beto" },
    ]);
  });

  it("gives the data revision: the profile's _rev when moved", async () => {
    const rows = await groq(`*[_type == "teamMembers"] | order(_id asc) { _id, "_dataRev": ${priv("_rev")} }`);
    expect(rows).toEqual([
      { _id: "m-moved", _dataRev: "profile-rev" },
      { _id: "m-old", _dataRev: "old-rev" },
    ]);
  });

  it("works after a dereference", async () => {
    const row = await groq(`*[_id == "role-1"][0] { "leads": Lead[]->{ _id, ${memberFields(["member_name"])} } }`);
    expect(row).toEqual({ leads: [{ _id: "m-moved", member_name: "Anel" }, { _id: "m-old", member_name: "Beto" }] });
  });

  it("works in a filter and in order()", async () => {
    expect(await groq(`*[_type == "teamMembers" && ${priv("slug.current")} == $s][0]._id`, { s: "anel" })).toBe("m-moved");
    expect(await groq(`*[_type == "teamMembers"] | order(${priv("member_name")} desc)._id`)).toEqual(["m-old", "m-moved"]);
  });

  it("refuses anything but a plain field path", () => {
    expect(() => priv("a, b")).toThrow();
    expect(() => priv("x->y")).toThrow();
    expect(() => memberFields(["ok", "no pe"])).toThrow();
  });
});

describe("MEMBER_PHOTO", () => {
  it("projects the profile's photo key and hash, or the public asset of a not-moved member", async () => {
    const rows = await groq(`*[_type == "teamMembers"] | order(_id asc) { _id, ${MEMBER_PHOTO} }`);
    expect(rows).toEqual([
      { _id: "m-moved", _photoKey: "k".repeat(22), _photoSha: "a".repeat(64), _photoAssetUrl: null, googlePhotoUrl: null },
      {
        _id: "m-old",
        _photoKey: null,
        _photoSha: null,
        _photoAssetUrl: "https://cdn.sanity.io/images/x/y/abc.jpg",
        googlePhotoUrl: "https://lh3.googleusercontent.com/beto",
      },
    ]);
  });
});

describe("MEMBER_PHOTO_VALUE", () => {
  it("is an object in the member's scope, also after a dereference", async () => {
    const row = await groq(`*[_id == "role-1"][0] { "leads": Lead[]->{ _id, "photoUrl": ${MEMBER_PHOTO_VALUE} } }`);
    expect(row).toEqual({
      leads: [
        { _id: "m-moved", photoUrl: { _photoValue: true, _photoKey: "k".repeat(22), _photoSha: "a".repeat(64), _photoAssetUrl: null, _photoGoogle: null } },
        {
          _id: "m-old",
          photoUrl: {
            _photoValue: true,
            _photoKey: null,
            _photoSha: null,
            _photoAssetUrl: "https://cdn.sanity.io/images/x/y/abc.jpg",
            _photoGoogle: "https://lh3.googleusercontent.com/beto",
          },
        },
      ],
    });
  });
});

describe("privObject()", () => {
  it("projects one object from whichever document holds the data", async () => {
    const rows = await groq(`*[_type == "teamMembers"] | order(_id asc) { _id, ${privObject(["member_name", "slug"])} }`);
    expect(rows).toEqual([
      { _id: "m-moved", _p: { member_name: "Anel", slug: { current: "anel" } } },
      { _id: "m-old", _p: { member_name: "Beto", slug: { current: "beto" } } },
    ]);
  });
});

describe("WORSHIP_AUDIENCE_GROQ_FILTER (app/ministries.ts may not import priv)", () => {
  it("spells out exactly priv(\"ministries\")", async () => {
    const { MEMBER_MINISTRIES_GROQ } = await import("@/app/ministries");
    expect(MEMBER_MINISTRIES_GROQ).toBe(priv("ministries"));
  });

  it("keeps a moved Kids-only member out, whose stub has no ministries", async () => {
    const { WORSHIP_AUDIENCE_GROQ_FILTER } = await import("@/app/ministries");
    const dataset = [
      { _id: "k", _type: "teamMembers", privateSince: "2026-12-20T00:00:00Z" },
      { _id: memberPrivateId("k"), _type: "memberPrivate", ministries: ["kids"] },
      { _id: "w", _type: "teamMembers", privateSince: "2026-12-20T00:00:00Z" },
      { _id: memberPrivateId("w"), _type: "memberPrivate" },
      { _id: "o", _type: "teamMembers", ministries: ["kids", "worship"] },
    ];
    const q = `*[_type == "teamMembers" && ${WORSHIP_AUDIENCE_GROQ_FILTER}] | order(_id asc)._id`;
    const value = await evaluate(parse(q), { dataset });
    expect(await value.get()).toEqual(["o", "w"]);
  });
});
