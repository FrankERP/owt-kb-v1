// Names of the sign-in counters (ADR-0108). Import-free: the Studio schema loads it in the browser.
export const SIGN_IN_ATTEMPTS_TYPE = "signInAttempts";
/** Dotted, so private: only a token reads it (the dataset is public, ADR-0095). */
export const SIGN_IN_ATTEMPTS_ID_PREFIX = "signInAttempts.";
