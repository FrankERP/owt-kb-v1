import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";

export default withAuth(
  function middleware(req) {
    const { token } = req.nextauth;
    const { pathname } = req.nextUrl;

    // Signed in via SSO but email not found in Sanity teamMembers
    if (token && !token.sanityId) {
      return NextResponse.redirect(new URL("/auth/not-a-member", req.url));
    }

    // Sanity Studio requires admin role or higher — members cannot access it
    if (pathname.startsWith("/studio")) {
      const role = token?.role as string | undefined;
      if (role !== "super-admin" && role !== "admin") {
        return NextResponse.redirect(new URL("/", req.url));
      }
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token }) => !!token,
    },
  }
);

export const config = {
  // Protect everything except: auth pages, NextAuth API, the cron routes, the
  // service-readiness identity route, the theme gallery, the MCP route, the
  // OAuth register/token endpoints, /.well-known discovery, the native apps' API
  // (/api/app/v1, its own bearer guard, ADR-0091) and their two inert callback
  // pages (/app/callback/ios, /app/callback/android), the two public pages the App Store
  // listing links (/privacidad, /soporte: fixed text, no reads), the Android APK's page and its JSON
  // (/android, /android/latest.json: ADR-0105), and static assets.
  // (The identity route was already excluded and this comment had never said so.)
  // The theme gallery is a prerendered, data-free review surface — see ADR-0017
  // and the rationale block in app/utils/routeMatcher.ts. Studio is now included — it requires login + admin role
  // (checked above). `api/cron/*` is excluded because it authenticates with
  // `Authorization: Bearer ${CRON_SECRET}` inside each handler; a session gate
  // in front of a machine caller only ever redirects it to the sign-in page.
  // `api/calendar/*` is the member calendar feed: calendar apps fetch it without a
  // session and the handler verifies its own HMAC signature first (ADR-0057).
  // `api/mcp`, `api/oauth/register` and `api/oauth/token` (P0 plan step 5, spec
  // I11) authenticate themselves — bearer token, signed client id, signed code
  // — and `/.well-known/*` must be reachable before any login exists so
  // discovery works. `/oauth/authorize` and `/api/oauth/authorize` deliberately
  // stay gated; see app/utils/routeMatcher.ts for the full rationale.
  //
  // NOTE: Next.js requires this matcher to be a statically-analyzable string
  // literal (an imported constant is ignored at build time), so it is inlined
  // here. It MUST stay byte-for-byte equal to MIDDLEWARE_MATCHER in
  // app/utils/routeMatcher.ts, which carries the tested exclusion logic and a
  // sync guard (routeMatcher.test.ts). Each excluded prefix is anchored with
  // `(?:/|$)` so `/author` is not mistaken for a public `/auth` route.
  matcher: [
    "/((?!auth(?:/|$)|api/auth(?:/|$)|api/cron(?:/|$)|api/calendar(?:/|$)|api/health(?:/|$)|api/member-photo/[^/]+$|theme-gallery(?:/|$)|api/service-readiness-verification/identity$|api/mcp(?:/|$)|api/oauth/register$|api/oauth/token$|api/app/v1(?:/|$)|app/callback/(?:ios|android)$|privacidad$|soporte$|android(?:/latest\\.json)?$|\\.well-known(?:/|$)|_next/static(?:/|$)|_next/image(?:/|$)|favicon\\.ico$|LogoOasis\\.png$|icons(?:/|$)|manifest\\.webmanifest$).*)",
  ],
};
