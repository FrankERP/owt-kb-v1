// Names of the stored production error (ADR-0099). Import-free: the Studio schema loads it in the browser.
export const SERVER_ERROR_TYPE = "serverError";
/** Dotted, so private: only a token reads it (the dataset is public, ADR-0095). */
export const SERVER_ERROR_ID_PREFIX = "serverError.";
