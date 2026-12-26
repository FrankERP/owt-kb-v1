import { NextRequest, NextResponse } from "next/server";

import { bearerMatches } from "@/app/api/cron/member-private-migration/route";
import { alertSuperAdmins } from "@/app/utils/opsAlert";
import { BackupError, runSanityBackup, type BackupReport } from "@/app/utils/sanityBackup";
import { backupStoreConfigured, blobBackupStore } from "@/app/utils/sanityBackupStore";
import { dataset, projectId } from "@/sanity/env";
import { rawIntegrityClient } from "@/sanity/lib/operationalClient";

// The nightly Sanity backup (ADR-0098, docs/BACKUPS.md). Called by Vercel Cron (vercel.json) and by hand
// from `.github/workflows/sanity-backup.yml`. Production only: preview shares the dataset, and a second
// copier would only spend the store's free quota.
//
// It answers counts, never an id or a text: the workflow prints the answer into public Actions logs.
// A failed night MAILS the super-admins from here; a night that never ran is what `/api/health/backup`
// and its uptime check are for.
//
// 300 s is Hobby's ceiling with Fluid compute (vercel.json, ADR-0074). A normal run takes well under one minute; the first
// one also copies every album cover.
export const maxDuration = 300;

/** Everything ends before the platform's 300 s, so a night that hangs still reaches the alert below. */
const DEADLINE_MS = 240_000;
const EXPORT_API_VERSION = "v2025-02-19";
const COUNT_QUERY = `count(*[!(_id in path("_.**"))])`;

export interface BackupRouteDeps {
  configured: () => boolean;
  run: (started: number) => Promise<BackupReport>;
  alert: typeof alertSuperAdmins;
}

const realDeps: BackupRouteDeps = {
  configured: () => backupStoreConfigured(),
  run: (started) => {
    const signal = AbortSignal.timeout(DEADLINE_MS);
    return runSanityBackup({
      projectId,
      dataset,
      exportDataset: () => {
        const token = process.env.SANITY_API_READ_TOKEN;
        // An export without a token is not refused: it answers only the public documents.
        if (!token) throw new BackupError("no_read_token");
        return fetch(`https://${projectId}.api.sanity.io/${EXPORT_API_VERSION}/data/export/${dataset}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal,
        });
      },
      countDocuments: () => rawIntegrityClient.fetch<number>(COUNT_QUERY, {}, { signal }),
      fetchImage: (url) => fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) }),
      store: blobBackupStore(signal),
      imagesUntil: started + DEADLINE_MS - 40_000,
    });
  },
  alert: alertSuperAdmins,
};

export async function handleSanityBackup(req: Request, deps: BackupRouteDeps = realDeps): Promise<NextResponse> {
  if (!bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: false, error: "production_only" }, { status: 403 });
  }
  const started = Date.now();
  try {
    if (!deps.configured()) throw new BackupError("no_store");
    const report = await deps.run(started);
    console.info(JSON.stringify({ event: "sanity_backup_done", ...report }));
    // An error like any other from here on: it reaches the super-admins through ADR-0099.
    if (!report.housekeeping) console.error("[sanity-backup] the copy is good, but old copies or covers failed");
    if (report.housekeeping?.nearLimit) {
      await deps.alert({
        event: "sanity_backup_near_limit",
        subject: "Aviso: el respaldo de Backstage casi llena su espacio",
        title: "El respaldo se está quedando sin espacio",
        paragraphs: [
          `Las copias ocupan ${Math.round(report.housekeeping.storedBytes / 1_000_000)} MB de los 1,000 MB gratis de Vercel Blob.`,
          "Si se pasa del límite, Vercel bloquea el almacén 30 días y no habría copias nuevas. Hay que guardar menos días o mover las copias (docs/BACKUPS.md).",
        ],
        push: "Las copias casi llenan el espacio gratis. Revisa el correo.",
      });
    }
    return NextResponse.json(report);
  } catch (err) {
    const reason = err instanceof BackupError ? err.reason : "internal";
    console.warn(JSON.stringify({ event: "sanity_backup_failed", reason, name: err instanceof Error ? err.name : "unknown" }));
    const told = await deps.alert({
      event: "sanity_backup_failed",
      subject: "Alerta: falló el respaldo de Backstage",
      title: "No se pudo respaldar la base de datos",
      paragraphs: [
        `Motivo: ${reason}. Las copias anteriores siguen guardadas y no se borró ninguna.`,
        "Mañana se intenta otra vez solo. Si vuelve a fallar, hay que revisarlo (docs/BACKUPS.md explica cada motivo).",
      ],
      push: "No se pudo respaldar la base de datos. Revisa el correo.",
    });
    // Nobody got the mail: as a logged error it is tried again every hour (ADR-0099).
    if (!told) console.error(`[sanity-backup] failed: ${reason}`);
    return NextResponse.json({ ok: false, error: reason }, { status: 500 });
  }
}

export const GET = (req: NextRequest) => handleSanityBackup(req);
