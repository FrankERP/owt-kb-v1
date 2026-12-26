// Next's server hook: production errors reach the super-admins (ADR-0099, app/utils/serverErrorCapture.ts).
//
// Production only: preview shares the dataset, and its errors are watched by whoever is testing there.
// The import is dynamic and behind the runtime check, so no other build pulls the Sanity client in.
import type { Instrumentation } from "next";

type Capture = ReturnType<typeof import("./app/utils/serverErrorCapture").installErrorCapture>;
let capture: Capture | null = null;

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // `next build` also runs with VERCEL_ENV=production.
  if (process.env.VERCEL_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    const { installErrorCapture } = await import("./app/utils/serverErrorCapture");
    capture ??= installErrorCapture();
  } catch (err) {
    // A throw here would stop the server from starting.
    console.warn("[server-errors] capture not installed:", err instanceof Error ? err.name : "error");
  }
}

export const onRequestError: Instrumentation.onRequestError = async (err, _request, context) => {
  await capture?.onRequestError(err, context.routePath);
};
