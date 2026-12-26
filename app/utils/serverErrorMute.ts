// «What happens in here is not a new error» (ADR-0099). An alert that cannot be delivered logs an error of
// its own; heard, it would become tomorrow's alert, for ever. `alertSuperAdmins` runs inside this.
//
// On `globalThis` because Next bundles `instrumentation.ts` apart from the routes: a plain module
// variable would exist twice, and the listener would never see what the sender set.
import { AsyncLocalStorage } from "node:async_hooks";

const KEY = Symbol.for("owt.serverErrorMute");
const holder = globalThis as unknown as Record<symbol, AsyncLocalStorage<true> | undefined>;
const storage = (holder[KEY] ??= new AsyncLocalStorage<true>());

export const withoutErrorCapture = <T>(fn: () => Promise<T>): Promise<T> => storage.run(true, fn);
export const errorCaptureMuted = (): boolean => storage.getStore() === true;
