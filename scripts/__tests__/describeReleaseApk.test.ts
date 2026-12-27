// The gate of Android's public download (ADR-0105): an APK reaches GitHub Releases only if the one certificate that
// signed it is one the server trusts. Run here against stand-ins for the Android SDK's two tools, whose output is what
// changes between its versions.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = "native/android/scripts/describe-release-apk.sh";
const TRUSTED = /"((?:[0-9A-F]{2}:){31}[0-9A-F]{2})"/.exec(readFileSync("app/appAuth/androidAssetLinks.ts", "utf8"))![1];
const OURS = TRUSTED.replaceAll(":", "").toLowerCase();
const OTHER = "ab".repeat(32);

let sdk: string;
beforeAll(() => {
  sdk = mkdtempSync(join(tmpdir(), "apk-"));
  mkdirSync(join(sdk, "build-tools/37.0.0"), { recursive: true });
  writeFileSync(join(sdk, "app.apk"), "not a real one");
  for (const [tool, body] of [
    ["apksigner", 'printf "%s\\n" "$CERTS"'],
    ["aapt2", `echo "package: name='com.owtBackstage.app' versionCode='14' versionName='1.2.0' platformBuildVersionName='17'"`],
  ]) {
    const path = join(sdk, "build-tools/37.0.0", tool);
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  }
});
afterAll(() => rmSync(sdk, { recursive: true, force: true }));

const run = (certs: string[], code = "14", out: string[] = []) =>
  spawnSync("bash", [SCRIPT, join(sdk, "app.apk"), code, ...out], { encoding: "utf8", env: { ...process.env, ANDROID_HOME: sdk, CERTS: certs.join("\n") } });
const hasJq = (() => { try { execFileSync("jq", ["--version"]); return true; } catch { return false; } })();

describe("describe-release-apk.sh", () => {
  it.each([
    ["the older apksigner", [`Signer #1 certificate DN: CN=X`, `Signer #1 certificate SHA-256 digest: ${OURS}`, `Signer #1 certificate SHA-1 digest: ${"0".repeat(40)}`]],
    ["the newer one", [`V2 Signer: certificate DN: CN=X`, `V2 Signer: certificate SHA-256 digest: ${OURS}`]],
    ["one certificate under two schemes", [`V2 Signer: certificate SHA-256 digest: ${OURS}`, `V3.1 Signer: certificate SHA-256 digest: ${OURS}`]],
  ])("accepts our certificate as %s prints it", (_name, certs) => {
    const { status, stdout } = run(certs);
    expect(status).toBe(0);
    expect(stdout).toBe("version_name=1.2.0\nversion_code=14\n");
  });

  it.each([
    ["another key", [`V2 Signer: certificate SHA-256 digest: ${OTHER}`]],
    ["our key beside another", [`V2 Signer: certificate SHA-256 digest: ${OURS}`, `V3 Signer: certificate SHA-256 digest: ${OTHER}`]],
    ["two signers", [`Signer #1 certificate SHA-256 digest: ${OURS}`, `Signer #2 certificate SHA-256 digest: ${OTHER}`]],
    ["our key only as a source stamp", [`Source Stamp Signer certificate SHA-256 digest: ${OURS}`]],
    ["no certificate", ["Verifies"]],
  ])("refuses %s", (_name, certs) => {
    const { status, stdout } = run(certs);
    expect(status).not.toBe(0);
    expect(stdout).toBe("");
  });

  it("refuses another version code", () => {
    expect(run([`V2 Signer: certificate SHA-256 digest: ${OURS}`], "15").status).not.toBe(0);
  });

  it.runIf(hasJq)("describes the APK it hands out", () => {
    const out = join(sdk, "release");
    expect(run([`V2 Signer: certificate SHA-256 digest: ${OURS}`], "14", [out]).status).toBe(0);
    expect(JSON.parse(readFileSync(join(out, "backstage.json"), "utf8"))).toMatchObject({ versionCode: 14, versionName: "1.2.0", certSha256: TRUSTED, size: 14 });
  });
});
