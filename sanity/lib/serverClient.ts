import { createClient } from "next-sanity";
import { apiVersion, dataset, projectId } from "../env";
import { guardClient } from "./tokenGuard";

// Read-only client — used in NextAuth callbacks and Server Components. Guarded (tokenGuard.ts):
// on Vercel it refuses to run without its token, because hidden member data needs it (ADR-0095 I5).
export const serverClient = guardClient(createClient({
  projectId,
  dataset,
  apiVersion,
  useCdn: false,
  token: process.env.SANITY_API_READ_TOKEN,
}), "SANITY_API_READ_TOKEN");

// Write-capable client — used in admin API routes that mutate data.
export const writeClient = guardClient(createClient({
  projectId,
  dataset,
  apiVersion,
  useCdn: false,
  token: process.env.SANITY_WRITE_TOKEN,
}), "SANITY_WRITE_TOKEN");
