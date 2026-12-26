// The day a shared service link points to (`servicePath`), for `/`. Published only, through the
// published perspective: a hidden service and one that never existed answer the same, null.
import "server-only";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { serviceDayKey } from "./serviceReadSelect";

export const SERVICE_DAY_QUERY = `*[_type in ["sunday_role", "saturday_role", "special_role"] && _id == $id && published != false][0]{ "day": coalesce(week, date) }`;

export async function readServiceDay(id: string): Promise<string | null> {
  const row = await operationalClient.fetch<{ day?: unknown } | null>(SERVICE_DAY_QUERY, { id });
  return serviceDayKey(row?.day);
}
