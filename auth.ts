import NextAuth, { type NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { serverClient, writeClient } from "./sanity/lib/serverClient";
import { isMemberActive, getMemberAccess, fetchMemberAccessFresh } from "@/app/utils/memberAccess";
import { sessionEndedByPasswordChange, verifySessionProof } from "@/app/utils/accountStepUp";
import { checkSignIn } from "@/app/utils/signInLimit";
import { normalizeMinistries, isMinistryId } from "@/app/ministries";
import { createLoginEvent, resolveVerificationOwnership } from "@/app/utils/srVerificationLoginEvent";
import { MEMBER_PHOTO, memberFields, priv, type RawMemberPhoto } from "@/app/utils/memberPrivateGroq";
import { isLegacyAssetPicture, ME_AVATAR_PATH, sessionPicture } from "@/app/utils/memberPhotoUrl";
import { commitMemberUnguarded } from "@/app/utils/memberPrivateWrite";

type OWTRole = "super-admin" | "admin" | "content-editor" | "member";

type SanityMember = {
  _id: string;
  member_name: string;
  alias?: string | null;
  role: OWTRole | null;
  passwordHash: string | null;
} & RawMemberPhoto;

/**
 * The sign-in lookup by stored email (credentials and SSO). Exported for the member private data
 * migration's `selfcheck` (plan 2026-12-16-member-private-data §7), which runs this very read to prove a
 * moved member can still sign in; it answers booleans only.
 */
export async function getMemberByEmail(email: string): Promise<SanityMember | null> {
  // Through priv() (ADR-0095): a moved member's email, role and hash live in its profile.
  // The raw photo, not a URL: the session's picture is sessionPicture(), never a signed URL.
  return serverClient.fetch<SanityMember | null>(
    `*[_type == "teamMembers" && lower(${priv("email")}) == lower($email)][0] {
      _id, ${memberFields(["member_name", "alias", "role", "passwordHash"])},
      ${MEMBER_PHOTO}
    }`,
    { email }
  );
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId:     process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    CredentialsProvider({
      name: "Email y contraseña",
      credentials: {
        email:    { label: "Email",      type: "email"    },
        password: { label: "Contraseña", type: "password" },
      },
      async authorize(credentials, req) {
        const email = credentials?.email;
        const password = credentials?.password;
        // Strings, whatever the body was: NextAuth also takes JSON.
        if (typeof email !== "string" || typeof password !== "string" || !email || !password) return null;

        // Two limits, both taken before the compare (`signInLimit.ts`): wrong answers per network (30 per
        // 15 minutes, ADR-0108) and per member (5, Fable review 2026-12-23). An email with no account, or an
        // account with no password, goes through the same work: the answer never says who is on the team.
        // The thrown messages reach the sign-in page as `error`, which says which one it was.
        const member = await getMemberByEmail(email);
        const account = member?.passwordHash ? { _id: member._id, passwordHash: member.passwordHash } : null;
        const checked = await checkSignIn(account, { email, password, headers: req?.headers });
        if (!checked.ok) {
          if (checked.reason === "too_many") throw new Error("TooManyAttempts");
          if (checked.reason === "too_many_network") throw new Error("TooManyFromNetwork");
          if (checked.reason === "unavailable") throw new Error("Unavailable");
          return null;
        }
        if (!member) return null;

        if (!(await isMemberActive(member._id))) return null;

        // Service Readiness A3 §4: carry the isolated-verification run markers
        // from the request into the sign-in event, and ONLY when the deployment's
        // own environment, its commit SHA / deployment id, and the live dataset
        // lease owner all agree (see app/utils/srVerificationLoginEvent.ts).
        // An unmarked request resolves to null and adds no field at all, so an
        // ordinary sign-in is unchanged.
        const srVerification = await resolveVerificationOwnership({ headers: req?.headers });

        return {
          id:       member._id,
          name:     member.member_name,
          email,
          // Attach the member's photo so the navbar avatar shows on credentials
          // login too. NextAuth maps user.image → token.picture → session.user.image.
          // A stable path, not a signed URL: the session outlives a URL's expiry.
          image:    sessionPicture(member) ?? undefined,
          role:     member.role ?? "member",
          sanityId: member._id,
          alias:    member.alias ?? null,
          ...(srVerification ? { srVerification } : {}),
        };
      },
    }),
  ],

  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 }, // 7-day sessions
  secret: process.env.NEXTAUTH_SECRET,

  pages: {
    signIn: "/auth/signin",
  },

  events: {
    async signIn({ user, account }) {
      try {
        if (!user.email) return;
        const member = await serverClient.fetch<SanityMember | null>(
          `*[_type == "teamMembers" && lower(${priv("email")}) == lower($email)][0] {
            _id, ${memberFields(["member_name", "role", "passwordHash"])}
          }`,
          { email: user.email }
        );
        if (!member?._id) return;

        // A3 §4: `srVerification` is present only when the credentials
        // authorization above proved isolated-verification run ownership. With it
        // absent the created document is the historical one plus its private dotted id.
        await createLoginEvent({
          client: writeClient,
          memberId: member._id,
          email: user.email,
          provider: account?.provider ?? "credentials",
          timestamp: new Date().toISOString(),
          ownership: user.srVerification ?? null,
        });

        // Sync Google photo URL on every Google sign-in (simple string — no download needed)
        if (account?.provider === "google" && user.image) {
          try {
            const hostname = new URL(user.image).hostname;
            if (hostname !== "lh3.googleusercontent.com") {
              throw new Error(`Unexpected image host: ${hostname}`);
            }
            const googlePhotoUrl = user.image;
            // On whichever document holds the person's data (ADR-0095).
            await commitMemberUnguarded(member._id, () => ({ set: { googlePhotoUrl } }));
          } catch (err) {
            console.error("[auth] Failed to sync Google photo URL:", err);
          }
        }
      } catch (err) {
        console.error("[auth] Failed to log sign-in event:", err);
      }
    },
  },

  callbacks: {
    async jwt({ token, user, trigger, session: updatePayload }) {
      // Handle session.update() calls for impersonation
      if (trigger === "update" && updatePayload) {
        // The browser that just changed the password keeps its own session: the change route
        // handed it a proof over the new `sessionsValidAfter`, read FRESH here (the 30 s cache may
        // still hold the old value). A copied cookie never saw that answer, so it cannot renew.
        if (updatePayload.sessionProof && token.sanityId && !token.isImpersonating) {
          const live = await fetchMemberAccessFresh(token.sanityId);
          if (verifySessionProof(token.sanityId, live.sessionsValidAfter, updatePayload.sessionProof)) {
            // Never behind the stamp, whatever another instance's clock said when it wrote it.
            token.signedInAt = Math.max(Date.now(), Date.parse(live.sessionsValidAfter ?? "") + 1 || 0);
          }
          return token;
        }
        if (updatePayload.impersonating) {
          // SECURITY: impersonation is super-admin-only. Enforce it here, server-side,
          // so a crafted session.update({ impersonating }) from a lesser role cannot
          // escalate privileges. When already impersonating, the *real* identity (and
          // therefore the role that matters) lives in __realAdmin.
          const realRole = token.__realAdmin?.role ?? token.role;
          if (realRole !== "super-admin") return token;

          // `ministries`/`managesMinistries` are projected because this branch
          // RETURNS EARLY, before the refresh block below that normally sets
          // them. Without them the token would carry the ADMIN's ministries
          // beside the TARGET's sanityId: impersonating a Kids manager showed
          // no "Planear Kids" link, because the nav asked a session that still
          // described the admin. The server guards were unaffected (they re-read
          // getMemberAccess by sanityId), so the page was reachable by URL — it
          // was the entry point that vanished.
          const target = await serverClient.fetch<{
            _id: string;
            member_name: string;
            alias?: string | null;
            role: OWTRole | null;
            ministries?: string[] | null;
            managesMinistries?: string[] | null;
          } | null>(
            `*[_type == "teamMembers" && _id == $id][0] { _id, ${memberFields(["member_name", "alias", "role", "ministries", "managesMinistries"])} }`,
            { id: updatePayload.impersonating }
          );
          if (target) {
            // Snapshot the original admin identity once; don't clobber it when
            // switching impersonation targets, or "stop" would restore the wrong user.
            if (!token.__realAdmin) {
              token.__realAdmin = {
                role:     token.role ?? "member",
                sanityId: token.sanityId ?? "",
                name:     token.name,
                alias:    token.alias ?? null,
                ministries:        token.ministries,
                managesMinistries: token.managesMinistries,
              };
            }
            token.role           = target.role ?? "member";
            token.sanityId       = target._id;
            token.name           = target.member_name;
            token.alias          = target.alias ?? null;
            token.ministries        = normalizeMinistries(target.ministries);
            token.managesMinistries = Array.isArray(target.managesMinistries)
              ? target.managesMinistries.filter(isMinistryId)
              : [];
            token.isImpersonating = true;
            token.realAdminName  = token.__realAdmin.name ?? undefined;
          }
        } else if (updatePayload.stopImpersonating && token.__realAdmin) {
          token.role           = token.__realAdmin.role;
          token.sanityId       = token.__realAdmin.sanityId;
          token.name           = token.__realAdmin.name;
          token.alias          = token.__realAdmin.alias;
          // Restored from the snapshot, not recomputed: stopping must give the
          // admin THEIR nav back, not leave the target's ministries behind.
          token.ministries        = token.__realAdmin.ministries;
          token.managesMinistries = token.__realAdmin.managesMinistries;
          token.isImpersonating = false;
          token.realAdminName  = undefined;
          token.__realAdmin    = undefined;
        }
        return token;
      }

      // On first sign-in, user object is populated
      if (user) {
        // When THIS sign-in happened: the step-up for an email change (`accountStepUp.ts`) and the
        // end of sessions older than a password change both read it.
        token.signedInAt = Date.now();
        // Credentials provider already attaches role + sanityId + alias
        if ("sanityId" in user && user.sanityId) {
          token.role     = (user as any).role;
          token.sanityId = user.sanityId;
          token.alias    = (user as any).alias ?? null;
          return token;
        }
        // SSO providers: look up member by email
        if (token.email) {
          const member = await getMemberByEmail(token.email);
          if (member) {
            token.role     = member.role ?? "member";
            token.sanityId = member._id;
            token.alias    = member.alias ?? null;
            // Backstage's name, as the password door sets it, never Google's: without an alias the
            // app finds «te toca» by this name, and «Anel Susana R.» would match nobody's seat.
            token.name     = member.member_name || token.name;
            // An uploaded photo wins over the Google one, as everywhere else in the app.
            // Set on token.picture, never user.image: events.signIn parses user.image with
            // new URL() to sync googlePhotoUrl, and a relative path would throw there.
            if (sessionPicture(member) === ME_AVATAR_PATH) token.picture = ME_AVATAR_PATH;
          }
          // If member not found, sanityId stays undefined → middleware redirects
        }
      }

      // A session made before R1 may carry the public asset URL, which `purge` removes.
      if (isLegacyAssetPicture(token.picture)) token.picture = ME_AVATAR_PATH;

      // Backfill alias for sessions that predate this field (runs once, then cached in JWT)
      if (token.alias === undefined && token.sanityId) {
        try {
          const m = await serverClient.fetch<{ alias?: string | null } | null>(
            `*[_type == "teamMembers" && _id == $id][0] { ${memberFields(["alias"])} }`,
            { id: token.sanityId }
          );
          token.alias = m?.alias ?? null;
        } catch { /* non-fatal */ }
      }

      // Revocation + role refresh: on every token refresh, re-read the live
      // member doc (30s TTL, single fetch shared with the revocation check).
      // Drop the session if the (effective) member — or, during impersonation,
      // the REAL admin — was disabled/removed. Then overwrite the token role
      // with the CURRENT role, so a demotion/promotion takes effect within the
      // TTL instead of persisting for the 7-day token lifetime.
      const effectiveId = token.sanityId;
      const realAdminId = token.__realAdmin?.sanityId;
      const eff = effectiveId ? await getMemberAccess(effectiveId) : null;
      const real = realAdminId ? await getMemberAccess(realAdminId) : null;
      // A password change or reset ends every session that signed in before it. The person whose
      // password it is: the real admin while impersonating, else the effective member.
      const owner = realAdminId ? real : eff;
      if (
        (effectiveId && !eff?.active) ||
        (realAdminId && !real?.active) ||
        (owner && sessionEndedByPasswordChange(token.signedInAt, owner.sessionsValidAfter))
      ) {
        // Returning a token without sanityId makes proxy.ts + guards treat it as unauthenticated.
        return { ...token, sanityId: undefined, role: undefined };
      }

      // Effective identity carries its own (or the impersonated target's) live
      // role; keep the real admin's snapshot role fresh too so that stopping
      // impersonation restores their CURRENT role, not a stale one.
      // The ministries ride along with the role: they come from the SAME
      // getMemberAccess snapshot, so carrying them costs zero extra fetches, and
      // they live inside this `if (eff)` on purpose — during impersonation `eff`
      // is the TARGET, and the UI must reflect the effective identity's
      // ministries, not the admin's.
      //
      // Staleness note — READ THIS BEFORE GATING ANYTHING ON THE SESSION COPY.
      //
      // The impersonation branch above returns early, so it must set every
      // identity-derived claim itself. It sets `ministries`/`managesMinistries`
      // from the TARGET on start and from the `__realAdmin` snapshot on stop, so
      // there is no lag on either transition. An earlier version set neither and
      // the token carried the admin's ministries beside the target's `sanityId`:
      // impersonating a Kids manager rendered no "Planear Kids" link.
      //
      // What survives: `__realAdmin.ministries` is snapshotted once at
      // impersonation start and never refreshed (the line below refreshes only
      // `__realAdmin.role`). So if the admin's OWN ministries change while they
      // are impersonating, the first request after stopping restores the
      // snapshot's older values, and the next non-`update` jwt call overwrites
      // them from `getMemberAccess`. One request, self-healing, and it can only
      // ever show the admin a stale nav.
      //
      // All of that is tolerable ONLY because this copy is render-only — every
      // server-side authorization decision re-reads `getMemberAccess` by the
      // effective `sanityId`. The day something authorizes off the session copy,
      // this stops being cosmetic. `NavMenu` is currently the only reader.
      if (eff) {
        token.role              = (eff.role ?? "member") as OWTRole;
        token.ministries        = eff.ministries;
        token.managesMinistries = eff.managesMinistries;
      }
      if (real && token.__realAdmin) token.__realAdmin.role = (real.role ?? "member") as OWTRole;

      return token;
    },

    async session({ session, token }) {
      if (session.user) {
        session.user.id              = token.sub ?? "";
        session.user.role            = token.role ?? "member";
        session.user.sanityId        = token.sanityId ?? "";
        session.user.alias           = token.alias ?? null;
        session.user.isImpersonating = token.isImpersonating ?? false;
        session.user.realAdminName   = token.realAdminName;
        session.user.signedInAt      = token.signedInAt;
        // `?? ["worship"]` mirrors the storage-level normalization: a token minted
        // before this deploy carries neither key, and it must behave as a worship
        // member rather than a member of nothing.
        session.user.ministries        = token.ministries ?? ["worship"];
        session.user.managesMinistries = token.managesMinistries ?? [];
      }
      return session;
    },
  },
};

const handler = NextAuth(authOptions);
export { handler as GET, handler as POST };
