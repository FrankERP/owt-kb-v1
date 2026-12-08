// A-M5 spec D5: one home for the Spanish of «Disponibilidad». The phone's «sin propuesta» sentences are the
// web's minus « en Servicios» (the phone's card has «Abrir el servicio»), and the module stays neutral.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { BLOCKED_COPY, NONE_COPY, NONE_COPY_PHONE, SWEEP_COPY } from "../availabilityCopy";

describe("availabilityCopy", () => {
  it("each phone sentence is the web one minus « en Servicios»", () => {
    expect(Object.keys(NONE_COPY_PHONE).sort()).toEqual(Object.keys(NONE_COPY).sort());
    for (const reason of Object.keys(NONE_COPY) as Array<keyof typeof NONE_COPY>) {
      expect(NONE_COPY_PHONE[reason]).toBe(NONE_COPY[reason].replace(" en Servicios", ""));
      expect(NONE_COPY_PHONE[reason]).not.toContain("en Servicios");
    }
  });

  it("the sweep's blocked sentence is the web's", () => {
    expect(SWEEP_COPY.blocked("engine")).toBe(`No se pudo revisar: ${BLOCKED_COPY.engine}`);
  });

  it("is a neutral module: no \"use client\", no client import; the web component imports it", () => {
    const src = readFileSync(path.join(__dirname, "../availabilityCopy.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");
    expect(src).not.toMatch(/["']use client["']/);
    expect(src).not.toMatch(/from ["']@\/app\/components\//);
    const web = readFileSync(path.join(__dirname, "../../components/admin/AvailabilityProposals.tsx"), "utf8");
    expect(web).toContain('from "@/app/utils/availabilityCopy"');
    expect(web).not.toMatch(/const (NONE_COPY|BLOCKED_COPY|CONFLICT_COPY)\b/);
  });
});
