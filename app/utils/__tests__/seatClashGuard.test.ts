// The server's seat-clash guard (ADR-0078): what a write ADDS, judged with the
// member's current «Canta y toca a la vez», and the one sentence every refusal
// surface prints.

import { describe, expect, it } from "vitest";

import { clashReason } from "@/app/components/admin/candidateRanking";
import { SINGS_AND_PLAYS_HINT } from "@/app/components/admin/seatModel";
import type { NormalizedSeats } from "@/app/utils/roleWriteRequest";
import {
  addedSeatClashes,
  seatClashDetails,
  seatClashSentence,
  seatClashSentencesOf,
  UNKNOWN_MEMBER_NAME,
} from "@/app/utils/seatClashGuard";

const NONE = new Set<string>();

function seats(over: Partial<NormalizedSeats> = {}): NormalizedSeats {
  return { leads: [], bgvs: [], chorus: [], instruments: [], foh: [], ...over };
}

const titoCoroDrums = seats({ chorus: ["tito"], instruments: [{ instrument: "Drums", personId: "tito" }] });

describe("addedSeatClashes", () => {
  it("refuses Coro + Drums on a create for an unmarked member, and allows it for a marked one", () => {
    const added = addedSeatClashes(null, titoCoroDrums, NONE);
    expect(added).toHaveLength(1);
    expect(added[0].memberId).toBe("tito");
    expect(added[0].seats.map((s) => s.label)).toEqual(["Coro", "Drums"]);
    expect(addedSeatClashes(null, titoCoroDrums, new Set(["tito"]))).toEqual([]);
  });

  it("adds nothing when an edit keeps an old pair and changes something else", () => {
    const after = { ...titoCoroDrums, foh: [{ role: "Console", personId: "anel" }] };
    expect(addedSeatClashes(titoCoroDrums, after, NONE)).toEqual([]);
  });

  it("adds both new pairs when Bass joins an old Coro + Drums", () => {
    const after = seats({
      chorus: ["tito"],
      instruments: [
        { instrument: "Drums", personId: "tito" },
        { instrument: "Bass", personId: "tito" },
      ],
    });
    const added = addedSeatClashes(titoCoroDrums, after, NONE);
    expect(added.map((c) => c.seats.map((s) => s.label))).toEqual([
      ["Coro", "Bass"],
      ["Bass", "Drums"],
    ]);
  });

  it("treats the same person twice in one seat as a pair (lead, lead)", () => {
    const added = addedSeatClashes(null, seats({ leads: ["gali", "gali"] }), new Set(["gali"]));
    expect(added).toHaveLength(1);
    expect(added[0].seats.map((s) => s.seatId)).toEqual(["lead", "lead"]);
  });

  it("refuses Lead + BGV even for a marked member, and allows FOH beside a voice", () => {
    expect(addedSeatClashes(null, seats({ leads: ["frank"], bgvs: ["frank"] }), new Set(["frank"]))).toHaveLength(1);
    expect(addedSeatClashes(null, seats({ leads: ["anel"], foh: [{ role: "Console", personId: "anel" }] }), NONE)).toEqual([]);
  });

  it("adds nothing when one side of an old pair is removed", () => {
    expect(addedSeatClashes(titoCoroDrums, seats({ chorus: ["tito"] }), NONE)).toEqual([]);
  });

  it("reads a stored «drums» and a requested «Drums» as one seat", () => {
    const stored = seats({ chorus: ["tito"], instruments: [{ instrument: "drums", personId: "tito" }] });
    expect(addedSeatClashes(stored, titoCoroDrums, NONE)).toEqual([]);
    const oddStored = seats({ chorus: ["tito"], instruments: [{ instrument: "cajón", personId: "tito" }] });
    const oddAfter = seats({ chorus: ["tito"], instruments: [{ instrument: "Cajón", personId: "tito" }] });
    expect(addedSeatClashes(oddStored, oddAfter, NONE)).toEqual([]);
  });

  it("counts copies: a third Lead beside an old duplicate is added", () => {
    const before = seats({ leads: ["gali", "gali"] });
    expect(addedSeatClashes(before, seats({ leads: ["gali", "gali", "gali"] }), NONE)).toHaveLength(1);
  });

  it("orders its output the same way every time", () => {
    const after = seats({
      chorus: ["zoe", "abel"],
      instruments: [
        { instrument: "Keys", personId: "zoe" },
        { instrument: "Drums", personId: "abel" },
      ],
    });
    const a = addedSeatClashes(null, after, NONE);
    const reversed = seats({
      chorus: ["abel", "zoe"],
      instruments: [
        { instrument: "Drums", personId: "abel" },
        { instrument: "Keys", personId: "zoe" },
      ],
    });
    expect(addedSeatClashes(null, reversed, NONE)).toEqual(a);
    expect(a.map((c) => c.memberId)).toEqual(["abel", "zoe"]);
  });
});

describe("seatClashSentence", () => {
  const [coroDrums] = addedSeatClashes(null, titoCoroDrums, NONE);

  it("names the person, both seats and, for voz + instrumento, the Miembros checkbox", () => {
    expect(seatClashSentence("Tito", coroDrums)).toBe(
      `Tito quedaría en Coro y Drums en el mismo servicio; ${SINGS_AND_PLAYS_HINT}.`,
    );
  });

  it("says «aparece dos veces» for one seat twice, with no hint", () => {
    const [twice] = addedSeatClashes(null, seats({ leads: ["gali", "gali"] }), NONE);
    expect(seatClashSentence("Gali", twice)).toBe("Gali aparece dos veces en Lead en el mismo servicio.");
  });

  it("falls back to a wording, never an empty name", () => {
    expect(seatClashSentence("  ", coroDrums).startsWith(UNKNOWN_MEMBER_NAME)).toBe(true);
  });

  it("shares its hint with C2's clashReason", () => {
    expect(clashReason("coro", true)).toContain(SINGS_AND_PLAYS_HINT);
  });
});

describe("seatClashDetails / seatClashSentencesOf", () => {
  it("round-trips the sentence through a refusal body, and never needs the id to render", () => {
    const details = seatClashDetails(addedSeatClashes(null, titoCoroDrums, NONE), new Map([["tito", "Tito"]]));
    expect(details).toEqual([
      expect.objectContaining({ memberId: "tito", name: "Tito", seats: ["Coro", "Drums"] }),
    ]);
    const sentences = seatClashSentencesOf({ error: "invalid_request", details: { issues: ["seat_clash"], seatClashes: details } });
    expect(sentences).toEqual([details[0].sentence]);
    expect(sentences.join(" ")).not.toContain("tito");
  });

  it("names an unread member with the fallback", () => {
    const [detail] = seatClashDetails(addedSeatClashes(null, titoCoroDrums, NONE), new Map());
    expect(detail.name).toBe(UNKNOWN_MEMBER_NAME);
  });

  it("yields nothing for a malformed or absent detail", () => {
    expect(seatClashSentencesOf(null)).toEqual([]);
    expect(seatClashSentencesOf({ details: { seatClashes: "x" } })).toEqual([]);
    expect(seatClashSentencesOf({ details: { seatClashes: [{ sentence: 3 }, null] } })).toEqual([]);
  });
});
