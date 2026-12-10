// MCP tool `get_integrity_queue` (admin parity phase 1, S1): the «Integridad de datos» queue as
// `/admin` → Servicios builds it (`integrityQueueFor` over the three `service-integrity` summaries
// of one service snapshot and the admin roles rows, the same pair the month planner reads), with the
// panel's Spanish labels. A domain that failed to read makes the answer say «inventario incompleto»,
// never «sin problemas». With `month`, the issues attached to that month's services are listed too.
//
// Document ids are shown because the cleanup tool asks for them; member ids never: an entry's
// `relatedIds` (an owner role, a missing member) are left out.
//
// The read itself is `readIntegrityQueue` (`app/utils/integrityQueueRead.ts`, N-SV1 D8), shared with the
// native app's «Datos de servicios» door; it fails closed when the snapshot's roles or members read failed.

import "server-only";

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ServiceRole } from "@/app/components/admin/serviceCardModel";
import {
  INTEGRITY_ACTION_COPY,
  INTEGRITY_INCOMPLETE_NOTE,
  INTEGRITY_KIND_LABEL,
  describeIntegrityReason,
  integrityQueueSummary,
  type IntegrityQueue,
  type IntegrityQueueEntry,
} from "@/app/components/admin/serviceIntegrityQueue";
import { kindOfType, serviceLabel } from "@/app/components/admin/v3Services";
import {
  defaultIntegrityQueueReadDeps,
  readIntegrityQueue,
  type IntegrityQueueReadDeps,
} from "@/app/utils/integrityQueueRead";
import { runReadTool, successResult } from "../reads/errors";

export const GET_INTEGRITY_QUEUE_INPUT = z
  .object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() })
  .strict();

export type GetIntegrityQueueArgs = z.infer<typeof GET_INTEGRITY_QUEUE_INPUT>;

export const GET_INTEGRITY_QUEUE_DESCRIPTION =
  "Muestra la cola «Integridad de datos» de /admin → Servicios: documentos de servicios, setlists o propuestas " +
  "con problemas que ningún servicio puede resolver solo (duplicados, borradores sin publicar, bloqueos " +
  "inconsistentes, referencias a miembros que ya no existen), cada uno con su motivo, los ids de los documentos y " +
  "la acción sugerida. Con month (\"YYYY-MM\") también lista los problemas de los servicios de ese mes. Si alguna " +
  "lectura falló, lo dice: nunca responde «sin problemas» sin haberlo comprobado. Solo lee: no cambia nada.";

/** The shared read's deps (`readIntegrityQueue`, N-SV1 D8): the tool and the native app's door. */
export type GetIntegrityQueueDeps = IntegrityQueueReadDeps;

function presentEntry(e: IntegrityQueueEntry) {
  // A dangling assignment's ids are the MISSING members' ids: never on the wire (members travel as
  // tokens, ADR-0062). The record that holds them and how many there are is what an admin acts on.
  const dangling = e.kind === "dangling_assignment";
  return {
    tipo: INTEGRITY_KIND_LABEL[e.kind],
    motivos: e.reasons.map(describeIntegrityReason),
    ids: dangling ? e.relatedIds : e.ids,
    ...(dangling ? { referenciasRotas: e.ids.length } : {}),
    bloquea: e.blocking,
    accion: INTEGRITY_ACTION_COPY[e.action],
  };
}

export function presentIntegrityQueue(queue: IntegrityQueue, roles: readonly ServiceRole[], month?: string) {
  const byService = month
    ? roles
        .filter((r) => r.date?.slice(0, 7) === month && (queue.byCard[r._id]?.length ?? 0) > 0)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
        .map((r) => {
          const kind = kindOfType(r._type);
          return {
            servicio: kind ? serviceLabel(kind, r.date, r.service_name) : r.date,
            serviceId: r._id,
            problemas: (queue.byCard[r._id] ?? []).map(presentEntry),
          };
        })
    : undefined;
  return {
    resumen: integrityQueueSummary(queue),
    ...(queue.incomplete ? { nota: INTEGRITY_INCOMPLETE_NOTE } : {}),
    cola: queue.entries.map(presentEntry),
    ...(byService ? { month, porServicio: byService } : {}),
  };
}

export async function getIntegrityQueueResult(args: GetIntegrityQueueArgs, deps: GetIntegrityQueueDeps = defaultIntegrityQueueReadDeps): Promise<CallToolResult> {
  return runReadTool("get_integrity_queue", async () => {
    // A failed roles or members read throws (D8a): the tool's one failure message, never «sin problemas».
    const { queue, roles } = await readIntegrityQueue(deps);
    return successResult(presentIntegrityQueue(queue, roles, args.month));
  });
}

export function registerGetIntegrityQueue(server: McpServer): void {
  server.registerTool(
    "get_integrity_queue",
    {
      title: "Ver la cola de integridad",
      description: GET_INTEGRITY_QUEUE_DESCRIPTION,
      inputSchema: GET_INTEGRITY_QUEUE_INPUT,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => getIntegrityQueueResult(args),
  );
}
