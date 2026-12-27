import { createHash } from "node:crypto";

/**
 * Has this password appeared in a known leak? (ADR-0109). Asked only when a password is set or changed,
 * never at sign-in: nobody who already has one is touched.
 *
 * Have I Been Pwned's range endpoint, by k-anonymity: the password is hashed HERE, and only the first 5 of
 * the hash's 40 characters leave. The answer lists every leaked hash that starts with them (hundreds), and
 * the match is made here, so the service learns neither the password nor whether it was found.
 * `Add-Padding` evens out the size of the answer; its filler lines carry a count of 0. Free, with no key.
 *
 * Never logs the password, its hash or the prefix. No `server-only`: `scripts/set-password.ts` uses it too.
 */

export type LeakCheck = "leaked" | "clear" | "unknown";

const RANGE_URL = "https://api.pwnedpasswords.com/range/";
/** The person waits for this with the form open; past it, the answer is «unknown». */
export const LEAK_TIMEOUT_MS = 2_000;

/** What a person reads, on the web and, as the server's `error`, in every installed app. */
export const LEAKED_PASSWORD_ERROR =
  "Esa contraseña ya apareció en filtraciones de otros sitios y es fácil de adivinar. Elige otra.";

/** Pure: is this 35-character suffix in the answer, with a real count? */
export function suffixIsListed(body: string, suffix: string): boolean {
  return body.split("\n").some((line) => {
    const [listed, count] = line.trim().split(":");
    return listed?.toUpperCase() === suffix && Number(count) > 0;
  });
}

/**
 * `unknown` when the service did not answer in time, or answered something else. Callers accept the
 * password then: a third party being down must not stop someone from changing a password, least of all one
 * they are changing because it leaked.
 */
export async function checkLeakedPassword(password: string): Promise<LeakCheck> {
  const sha1 = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  try {
    const res = await fetch(RANGE_URL + sha1.slice(0, 5), {
      headers: { "Add-Padding": "true" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(LEAK_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error("status");
    return suffixIsListed(await res.text(), sha1.slice(5)) ? "leaked" : "clear";
  } catch {
    console.warn("[password] leak check did not answer; accepted without it");
    return "unknown";
  }
}
