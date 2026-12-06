import { describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  NZAddressSearch,
  matchLeaves,
  resolveAddress,
} from "../../core/src/index.js";
import { packAddresses } from "../src/pack.js";

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

describe("packer -> core round-trip", () => {
  test("packs synthetic LINZ CSV with macrons, units, SH, and verifies SHA-256 + forward/reverse geocode", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nz-addr-pack-test-"));
    const csvPath = path.join(tmpDir, "sample.csv");
    const outDir = path.join(tmpDir, "out");

    try {
      const csv = [
        "address_id,address_number,address_number_suffix,unit,road_name,road_name_type,suburb_locality,town_city,territorial_authority,address_lifecycle,shape",
        '1,55,,,Cable,Street,Te Aro,Wellington,Wellington City,Current,"POINT (174.78167 -41.290659)"',
        '2,60,,,Cable,Street,Te Aro,Wellington,Wellington City,Current,"POINT (174.78120 -41.291200)"',
        '3,12,A,2,Māngere,Road,Ōtāhuhu,Auckland,Auckland,Current,"POINT (174.84210 -36.947200)"',
        '4,100,,,10,State Highway,Kerikeri,Kerikeri,Far North District,Current,"POINT (173.95010 -35.226800)"',
        '5,99,,,Old,Road,Te Aro,Wellington,Wellington City,Retired,"POINT (174.78000 -41.290000)"',
      ].join("\n");

      fs.writeFileSync(csvPath, csv, "utf8");

      await packAddresses(csvPath, outDir, {
        dataVersion: "2026-12-TEST",
        artifactPrefix: "2026-12-TEST-1",
      });

      const manifest = JSON.parse(
        fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"),
      );
      expect(manifest.version).toBe("3.2");
      expect(manifest.data_version).toBe("2026-12-TEST");
      expect(manifest.artifact_prefix).toBe("2026-12-TEST-1");
      expect(manifest.addresses_count).toBe(4); // Retired row excluded
      expect(manifest.road_names_count).toBe(3);

      // Verify SHA-256 & byte lengths in manifest.files
      for (const fileName of [
        "road_names.bin",
        "corridors.bin",
        "suburbs.bin",
        "strings.bin",
        "numbers.bin",
        "LINZ_ATTRIBUTION.txt",
      ]) {
        const raw = fs.readFileSync(path.join(outDir, fileName));
        const expected = manifest.files[fileName];
        expect(expected.bytes).toBe(raw.byteLength);
        expect(expected.sha256).toBe(
          crypto.createHash("sha256").update(raw).digest("hex"),
        );
      }

      const client = new NZAddressSearch({
        buffers: {
          roadNames: toArrayBuffer(fs.readFileSync(path.join(outDir, "road_names.bin"))),
          corridors: toArrayBuffer(fs.readFileSync(path.join(outDir, "corridors.bin"))),
          suburbs: toArrayBuffer(fs.readFileSync(path.join(outDir, "suburbs.bin"))),
          strings: toArrayBuffer(fs.readFileSync(path.join(outDir, "strings.bin"))),
          numbers: toArrayBuffer(fs.readFileSync(path.join(outDir, "numbers.bin"))),
          manifest,
        },
      });

      // Forward search + unit/macron check
      const mangere = await client.search("2/12A mangere rd auckland", 5);
      expect(mangere.corridors.length).toBe(1);
      expect(mangere.corridors[0].roadName).toBe("Māngere");
      expect(mangere.corridors[0].maxNum).toBe(12);
      const mLeaves = await client.loadNumbers(mangere.corridors[0]);
      const mMatch = matchLeaves(mLeaves, mangere.parsed.numberPart!);
      expect(mMatch.exact?.label).toBe("2/12A");

      // State Highway check
      const sh = await client.search("100 SH10 Kerikeri", 5);
      expect(sh.corridors.length).toBe(1);
      const shLeaves = await client.loadNumbers(sh.corridors[0]);
      const shResolved = resolveAddress(sh.corridors[0], shLeaves[0]);
      expect(shResolved.streetAddress).toBe("100 State Highway 10");

      // Reverse geocode check (~1m quantization accuracy)
      const rev = await client.reverseGeocode(-41.290659, 174.78167, {
        maxResults: 2,
      });
      expect(rev.matches[0]?.address.fullAddress).toBe(
        "55 Cable Street, Te Aro, Wellington",
      );
      expect(rev.matches[0]?.distanceMeters).toBeLessThan(3);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
