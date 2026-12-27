// Which part of a page the reader is in, for a menu that marks it (`SectionNav`, the song's sheet). The iPhone's
// `PageSections.at` and Android's `sectionAt` are copies, with the same table of cases.
//
// Neutral module (ADR-0028).

/**
 * The last part that starts above `line`; the last one of all at the end of the page, since a short last part never
 * climbs to the line. Two parts that start side by side (the lyric and the mixes on a wide screen) are the first.
 */
export function sectionAt(tops: readonly number[], line: number, atEnd: boolean): number {
  if (tops.length === 0) return -1;
  if (atEnd) return tops.length - 1;
  let at = 0;
  for (let i = 1; i < tops.length; i++) if (tops[i] <= line && tops[i] > tops[at]) at = i;
  return at;
}
