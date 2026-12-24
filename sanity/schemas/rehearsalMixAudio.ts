import { defineType } from "sanity";

/**
 * Internal: where one song's rehearsal-mix audio lives (ADR-0098).
 *
 * `_id` is `rehearsalMixAudio.<postId>`, dotted, so an untokened read never serves it. The production
 * dataset is public (Sanity Free), so a file reference on the `post` itself handed anyone the song ↔
 * audio-URL link with one GROQ query. Here only the server reads it, through the session-gated audio
 * routes (`/api/audio/...`, `/api/app/v1/songs/.../mixes/...`).
 *
 * `mixes[]` is the FULL rehearsal-mix items, `audioFile` and the uploaded file's original name
 * (`filename`) included; the post keeps the same items without `audioFile` for the player's rows.
 * `audioTracks[]` is the same for the older `post.audioTracks`. Written by
 * `scripts/ingest-rehearsal-mixes.mjs` and by the migration route (`app/utils/mixAudioMigration.ts`).
 *
 * NOT editable content: hidden and read-only in the Studio.
 */
export const rehearsalMixAudio = defineType({
  name: "rehearsalMixAudio",
  title: "Rehearsal mix audio (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: los archivos de audio de las mezclas de una canción. No editar ni borrar a mano.",
  fields: [
    { name: "post", title: "Canción", type: "reference", to: [{ type: "post" }], weak: true },
    {
      name: "mixes",
      title: "Mezclas",
      type: "array",
      of: [
        {
          type: "object",
          name: "rehearsalMixAudioItem",
          fields: [
            { name: "kind", type: "string" },
            { name: "track", type: "string" },
            { name: "family", type: "string" },
            { name: "tone", type: "string" },
            { name: "bpm", type: "number" },
            { name: "sourceHash", type: "string" },
            { name: "filename", type: "string", title: "Nombre original del archivo" },
            { name: "audioFile", type: "file" },
          ],
        },
      ],
    },
    {
      name: "audioTracks",
      title: "Audio tracks (viejos)",
      type: "array",
      of: [
        {
          type: "object",
          name: "rehearsalAudioTrackItem",
          fields: [
            { name: "title", type: "string" },
            { name: "tone", type: "string" },
            { name: "filename", type: "string" },
            { name: "audioFile", type: "file" },
          ],
        },
      ],
    },
  ],
  preview: { select: { title: "post.title" }, prepare: ({ title }: { title?: string }) => ({ title: title ?? "(canción)" }) },
});
