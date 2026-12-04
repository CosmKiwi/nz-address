import fs from "node:fs";
import path from "node:path";

const pkgRoot = path.resolve(import.meta.dir, "..");
const srcDir = path.join(pkgRoot, "src");
const distDir = path.join(pkgRoot, "dist");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// 1. Copy Svelte 5 component verbatim for consumer Svelte compilers
fs.copyFileSync(
  path.join(srcDir, "AddressComplete.svelte"),
  path.join(distDir, "AddressComplete.svelte"),
);

// 2. Emit compiled ESM entry & TypeScript declarations
fs.writeFileSync(
  path.join(distDir, "index.js"),
  `export { default as AddressComplete } from "./AddressComplete.svelte";\n`,
);

const typesSource = fs.readFileSync(path.join(srcDir, "types.ts"), "utf8");
fs.writeFileSync(path.join(distDir, "types.d.ts"), typesSource);
fs.writeFileSync(path.join(distDir, "types.js"), `export {};\n`);

fs.writeFileSync(
  path.join(distDir, "index.d.ts"),
  `import type { Component } from "svelte";
import type { AddressCompleteProps } from "./types.js";

export declare const AddressComplete: Component<AddressCompleteProps, {}, "value">;
export type { AddressCompleteProps, AddressTelemetry } from "./types.js";
export type {
  AddressLeaf,
  CorridorResult,
  ResolvedAddress,
} from "@cosmkiwi/nz-address";
`,
);

console.log("✅ Built @cosmkiwi/nz-address-svelte -> dist/");
