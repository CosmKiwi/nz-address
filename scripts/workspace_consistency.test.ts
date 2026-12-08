import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");

function readJson(relPath: string): any {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), "utf8"));
}

describe("workspace version & publish consistency", () => {
  test("all publishable packages share the same version and use workspace:^ for @cosmkiwi/nz-address", () => {
    const core = readJson("packages/core/package.json");
    const svelte = readJson("packages/svelte/package.json");
    const elements = readJson("packages/web-component/package.json");
    const packer = readJson("packages/packer/package.json");

    expect(svelte.version).toBe(core.version);
    expect(elements.version).toBe(core.version);
    expect(packer.version).toBe(core.version);

    // workspace:^ publishes as "^<core.version>" so consumers can receive compatible core updates
    expect(svelte.dependencies["@cosmkiwi/nz-address"]).toBe("workspace:^");
    expect(elements.dependencies["@cosmkiwi/nz-address"]).toBe("workspace:^");
  });

  test("bun.lock workspace versions are synced with packages/*/package.json (prevents stale bun publish resolution)", () => {
    const lockText = fs.readFileSync(path.join(ROOT, "bun.lock"), "utf8");
    for (const pkgPath of [
      "packages/core/package.json",
      "packages/svelte/package.json",
      "packages/web-component/package.json",
      "packages/packer/package.json",
    ]) {
      const pkg = readJson(pkgPath);
      const pattern = new RegExp(
        `"name":\\s*"${pkg.name.replace("/", "\\/")}"[\\s\\S]{0,120}"version":\\s*"([^"]+)"`,
      );
      const match = lockText.match(pattern);
      expect(match).not.toBeNull();
      expect(match?.[1]).toBe(pkg.version);
    }
  });
});
