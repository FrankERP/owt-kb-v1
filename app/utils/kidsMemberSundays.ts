// The member-facing «Próximos domingos» read of Oasis Kids: the next 8 PUBLISHED Sundays from today, each seat's pair
// dereferenced with its member ids. One definition, imported by `/kids` (`app/(client)/kids/page.tsx`) and the native
// app's `GET /api/app/v1/kids` (`appKidsRead.ts`, K1 D1), so the two reads cannot drift. Deliberately NOT in
// `kidsScheduleReads.ts`: that module is ADR-0022's draft-reading exemption, and this read must stay under
// `draftGatingCoverage.test.ts`'s `published == true` check.

/**
 * Published Sundays only, and the FILTER is `published == true` — stricter than
 * the `published != false` the worship types need. `kidsSchedule` is a new type
 * whose every document carries the field from birth, so the absent-field leniency
 * does not apply; and for a field-less document `null == true` is false, which
 * excludes it — the safe direction.
 *
 * The PROJECTION is `coalesce(published, false)`, never a bare `published`: a
 * missing field projects as `null`, not `false`, and that third state reads as
 * neither published nor draft.
 */
export const KIDS_MEMBER_SUNDAYS_QUERY = `*[_type == "kidsSchedule" && published == true && date >= $today] | order(date asc) [0...8] {
    date,
    "published": coalesce(published, false),
    "ensenanza": ensenanza->{ _id, name, "memberIds": members[]._ref },
    "chiquitos": chiquitos->{ _id, name, "memberIds": members[]._ref },
    "medianos":  medianos->{ _id, name, "memberIds": members[]._ref },
    "grandes":   grandes->{ _id, name, "memberIds": members[]._ref }
  }`;


/**
 * The same Sundays over a date window, every one in it (no cap): the native app's Calendario (N-C1), the
 * counterpart of `/schedule`'s Kids fragment (`published == true` too, ADR-0022). One projection with the
 * read above, so a seat reads the same on both.
 */
export const KIDS_MEMBER_WINDOW_QUERY = `*[_type == "kidsSchedule" && published == true && date >= $from && date <= $to] | order(date asc) {
    date,
    "published": coalesce(published, false),
    "ensenanza": ensenanza->{ _id, name, "memberIds": members[]._ref },
    "chiquitos": chiquitos->{ _id, name, "memberIds": members[]._ref },
    "medianos":  medianos->{ _id, name, "memberIds": members[]._ref },
    "grandes":   grandes->{ _id, name, "memberIds": members[]._ref }
  }`;
