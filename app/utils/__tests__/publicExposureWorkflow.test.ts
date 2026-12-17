// app/utils/__tests__/publicExposureWorkflow.test.ts — the exposure workflow counts, untokened, how many
// public member documents still hold each member field (plan §8). It lists the fields in shell, so this
// keeps that list equal to MEMBER_FIELDS: a new member field must show up in the public count too.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { MEMBER_FIELDS } from "../memberPrivateGroq";

const WORKFLOW = readFileSync(path.resolve(__dirname, "../../../.github/workflows/public-exposure.yml"), "utf8");

describe("public-exposure.yml", () => {
  it("counts every member field", () => {
    const loop = /for f in ([\s\S]*?); do/.exec(WORKFLOW);
    expect(loop).not.toBeNull();
    const listed = loop![1].replace(/\\\n/g, " ").split(/\s+/).filter(Boolean);
    expect([...listed].sort()).toEqual([...MEMBER_FIELDS].sort());
  });

  it("probes history, GraphQL, the export and the document endpoint, and needs no secret", () => {
    for (const probe of ["/data/history/production/documents/", "/data/history/production/transactions/", "/graphql/production/", "/data/export/production", "/data/doc/production/"]) {
      expect(WORKFLOW).toContain(probe);
    }
    expect(WORKFLOW).not.toMatch(/secrets\./);
  });
});
