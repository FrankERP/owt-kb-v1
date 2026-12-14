// GET /.well-known/assetlinks.json (rewritten here, next.config.mjs).
// Static JSON, no I/O, the same on every origin: which Android app may receive the
// sign-in callback (app/appAuth/androidAssetLinks.ts, ADR-0091). Google's verifier
// fetches it without cookies and refuses a redirect, which is why the public path
// is the `.well-known` rewrite, excluded from the session middleware.

import { androidAssetLinks } from "@/app/appAuth/androidAssetLinks";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(JSON.stringify(androidAssetLinks()), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
  });
}
