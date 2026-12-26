"use client";

import { useWakeLock } from "@/app/utils/useWakeLock";

/** Mounted beside a song's words: the screen does not dim while they are open. Draws nothing. */
export default function KeepAwake() {
  useWakeLock(true);
  return null;
}
