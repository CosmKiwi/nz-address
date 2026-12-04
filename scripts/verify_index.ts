// scripts/verify_index.ts
import fs from "node:fs";
import path from "node:path";
import {
  NZAddressSearch,
  matchLeaves,
  resolveAddress,
} from "../packages/core/dist/index.js";

const dir = path.resolve("./search_index");

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

const search = new NZAddressSearch({
  buffers: {
    roadNames: toArrayBuffer(fs.readFileSync(path.join(dir, "road_names.bin"))),
    corridors: toArrayBuffer(fs.readFileSync(path.join(dir, "corridors.bin"))),
    suburbs: toArrayBuffer(fs.readFileSync(path.join(dir, "suburbs.bin"))),
    strings: toArrayBuffer(fs.readFileSync(path.join(dir, "strings.bin"))),
    numbers: toArrayBuffer(fs.readFileSync(path.join(dir, "numbers.bin"))),
    manifest: JSON.parse(
      fs.readFileSync(path.join(dir, "manifest.json"), "utf8"),
    ),
  },
});

const queries = [
  "14 oriental pde wellington",
  "450 queen st auckland",
  "mangere",
  "māngere",
  "2/10 mount eden rd",
];

for (const q of queries) {
  const res = await search.search(q, 5);
  console.log(
    `\n🔎 "${q}" → ${res.corridors.length} corridor(s) in ${res.durationMs.toFixed(2)} ms (num: ${res.parsed.numberPart?.raw ?? "none"})`,
  );
  for (const c of res.corridors.slice(0, 3)) {
    console.log(
      `   - ${c.roadName} ${c.roadType}, ${c.suburb}, ${c.cityOrTa} (leaves=${c.leafCount}, maxNum=${c.maxNum})`,
    );
  }

  if (res.corridors.length > 0 && res.parsed.numberPart) {
    const top = res.corridors[0];
    const stats = await search.loadNumbersWithStats(top);
    const matched = matchLeaves(stats.leaves, res.parsed.numberPart, 5);
    const topLeaf = matched.exact || matched.matches[0];
    if (topLeaf) {
      const resolved = resolveAddress(top, topLeaf);
      console.log(
        `   ✅ Stage 2 (${stats.byteLength} B in ${stats.durationMs.toFixed(2)} ms): ${resolved.fullAddress} [${resolved.lat}, ${resolved.lon}]${matched.exact ? " (exact)" : matched.isNearestFallback ? " (nearest)" : " (candidates: " + matched.matches.map((m) => m.label).join(", ") + ")"}`,
      );
    }
  }
}
