// A Sanity client that refuses to run without its token on Vercel (ADR-0095 I5, I5b).
//
// WHY: member data lives in hidden documents (`memberPrivate.<id>`) that only a token can read. An
// untokened read of a hidden document does not fail: it answers «no record». So a deployment whose
// read token went missing would not crash, it would quietly show every person blank, treat every
// member as not moved and fall back to the stub, and let nobody sign in with no hint why. A loud,
// named error is better than a page that looks fine and is wrong.
//
// WHY AT CALL TIME, IN THE CLIENT: queries are often built in one module and run in another, so a
// check in the builders would miss some. Every member read goes through one of these clients, so
// the check lives where the query runs. It reads the token the client was actually built with
// (`config().token`), not the environment, so it proves this client can read hidden documents.
//
// WHY ONLY ON VERCEL (`VERCEL_ENV` production or preview): locally and in CI the tests mock the
// clients and the scripts build their own, so an empty token there is normal and must keep working.

/** Thrown when a guarded client is used on Vercel without its token. Names the missing variable. */
export class MissingSanityTokenError extends Error {
  readonly tokenVar: string;
  constructor(tokenVar: string) {
    super(`${tokenVar} is empty: this deployment cannot read hidden member data, so it refuses to read at all (ADR-0095).`);
    this.name = "MissingSanityTokenError";
    this.tokenVar = tokenVar;
  }
}

/** True where a missing token must stop the app: Vercel production and preview. */
export function tokenRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview";
}

/** The client methods that reach the Content Lake, reads and writes alike. */
export const GUARDED_METHODS = [
  "fetch",
  "getDocument",
  "getDocuments",
  "listen",
  "mutate",
  "create",
  "createOrReplace",
  "createIfNotExists",
  "delete",
  "patch",
  "transaction",
] as const;

type ConfigurableClient = { config(): { token?: string } };

/**
 * Wrap `client` so each Content Lake call first checks that the client carries a token, where
 * `tokenRequired()`. `withConfig` returns a client wrapped the same way, so a derived client cannot
 * escape the check. Everything else passes through untouched.
 */
export function guardClient<T extends object>(client: T, tokenVar: string): T {
  const methods = new Set<string>(GUARDED_METHODS);
  return new Proxy(client, {
    // The Sanity client keeps its config in private class fields (`#clientConfig`), which only the
    // real instance can read. So getters run against the target, and every method is bound to it:
    // called with the proxy as `this`, even `config()` would throw.
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      const fn = value as (...a: unknown[]) => unknown;
      if (prop === "withConfig") return (...args: unknown[]) => guardClient(fn.apply(target, args) as object, tokenVar);
      if (typeof prop !== "string" || !methods.has(prop)) return fn.bind(target);
      return (...args: unknown[]) => {
        if (tokenRequired() && !(target as unknown as ConfigurableClient).config().token) throw new MissingSanityTokenError(tokenVar);
        return fn.apply(target, args);
      };
    },
  });
}
