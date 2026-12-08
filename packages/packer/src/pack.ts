import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pl from "nodejs-polars";

interface SuburbMeta {
  id: number;
  suburb: string;
  city: string;
  ta: string;
}

interface AddressRecord {
  num: number;
  suffix: number;
  unit: number;
  lon: number;
  lat: number;
}

interface CorridorRecord {
  suburbId: number;
  typeId: number;
  numbers: AddressRecord[];
}

interface RoadGroup {
  searchKey: string;
  displayName: string;
  corridors: CorridorRecord[];
}

const LINZ_ATTRIBUTION = `LINZ Data Attribution
=====================
This package utilizes address point data and spatial metadata sourced from the
Land Information New Zealand (LINZ) Data Service:
- Layer: NZ Addresses (Layer ID: 123113)
- License: Creative Commons Attribution 4.0 International (CC BY 4.0)
- Copyright: Crown Copyright (Land Information New Zealand)

Reuse and Redistribution Notice:
You are free to use this data within personal, civic, or commercial applications,
provided attribution to Land Information New Zealand is retained.
`;

/**
 * Strips diacritics/macrons and lowercases for deterministic ASCII binary search.
 */
export function foldSearchKey(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Converts ALL-CAPS LINZ street types (e.g. "STATE HIGHWAY", "PARADE") to Title Case.
 */
function toTitleCase(str: string): string {
  return str
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface PackOptions {
  dataVersion?: string;
  /** Optional immutable subpath prefix recorded in manifest.json (e.g. "2026-10-LINZ"). */
  artifactPrefix?: string;
}

export async function packAddresses(
  csvPath: string,
  outDir: string,
  options: PackOptions = {},
) {
  console.time("⏱️  Total Normalized Build Time");
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Reading LINZ address data from: ${csvPath}`);

  const headerFd = fs.openSync(csvPath, "r");
  const headerBuf = Buffer.alloc(4096);
  const headerBytes = fs.readSync(headerFd, headerBuf, 0, headerBuf.length, 0);
  fs.closeSync(headerFd);
  const firstLine = headerBuf.toString("utf8", 0, headerBytes).split(/\r?\n/, 1)[0] || "";
  const hasRoadNameSuffix = firstLine
    .split(",")
    .some((col) => col.replace(/^"|"$/g, "").trim() === "road_name_suffix");

  const columns = [
    "address_id",
    "address_number",
    "address_number_suffix",
    "unit",
    "road_name",
    "road_name_type",
    ...(hasRoadNameSuffix ? ["road_name_suffix"] : []),
    "suburb_locality",
    "town_city",
    "territorial_authority",
    "address_lifecycle",
    "shape",
  ];

  let df = pl.readCSV(csvPath, { columns });

  console.log(`Total rows read from CSV: ${df.height.toLocaleString()}`);

  df = df.filter(pl.col("address_lifecycle").eq(pl.lit("Current")));
  console.log(`Ingesting ${df.height.toLocaleString()} current addresses...`);

  const records = df.toRecords();

  // 1. Intern strings & track unique road types
  const stringMap = new Map<string, number>();
  const stringPoolBuffers: Buffer[] = [];
  let currentStringOffset = 0;

  function internString(str: string): number {
    const s = str.trim();
    if (stringMap.has(s)) return stringMap.get(s)!;
    const buf = Buffer.from(s + "\0", "utf8");
    stringPoolBuffers.push(buf);
    const offset = currentStringOffset;
    stringMap.set(s, offset);
    currentStringOffset += buf.length;
    return offset;
  }

  const roadTypeMap = new Map<string, number>();
  let nextTypeId = 1;

  function getRoadTypeId(rawType: string, rawSuffix: string): number {
    const t = [toTitleCase(rawType), toTitleCase(rawSuffix)]
      .filter(Boolean)
      .join(" ");
    if (!t) return 0;
    if (!roadTypeMap.has(t)) {
      if (nextTypeId > 255) {
        throw new Error(
          `Road type dictionary overflow (>255 unique road_name_type + road_name_suffix combinations): "${t}"`,
        );
      }
      roadTypeMap.set(t, nextTypeId++);
    }
    return roadTypeMap.get(t)!;
  }

  // 2. Suburbs lookup
  const suburbMap = new Map<string, SuburbMeta>();
  let nextSuburbId = 1;

  // 3. Hierarchical Grouping: Road Name (folded key) -> Corridors -> Numbers
  const roadMap = new Map<string, RoadGroup>();

  for (let i = 0; i < records.length; i++) {
    const row = records[i];
    const displayRoadName = String(row.road_name || "").trim();
    const searchKey = foldSearchKey(displayRoadName);
    if (!searchKey) continue;

    // Parse WKT "POINT (173.0352563333 -40.86479353962494)"
    const shapeStr = String(row.shape || "");
    const spaceIdx = shapeStr.indexOf(" ", 7);
    const closeParenIdx = shapeStr.indexOf(")", spaceIdx);
    if (spaceIdx === -1 || closeParenIdx === -1) continue;

    const rawLon = Number.parseFloat(shapeStr.slice(7, spaceIdx));
    const lat = Number.parseFloat(shapeStr.slice(spaceIdx + 1, closeParenIdx));
    if (Number.isNaN(rawLon) || Number.isNaN(lat)) continue;
    // Wrap antimeridian-crossing NZ islands (Chatham Islands ~ -176.5° -> +183.5°)
    const lon = rawLon < 0 ? rawLon + 360.0 : rawLon;

    // Suburb registration
    const suburbStr = String(row.suburb_locality || "").trim();
    const cityStr = String(row.town_city || "").trim();
    const taStr = String(row.territorial_authority || "").trim();
    const subKey = `${suburbStr}:${cityStr}:${taStr}`.toLowerCase();

    let subMeta = suburbMap.get(subKey);
    if (!subMeta) {
      subMeta = {
        id: nextSuburbId++,
        suburb: suburbStr,
        city: cityStr,
        ta: taStr,
      };
      suburbMap.set(subKey, subMeta);
    }

    const typeId = getRoadTypeId(
      String(row.road_name_type || ""),
      String(row.road_name_suffix || ""),
    );

    let road = roadMap.get(searchKey);
    if (!road) {
      road = { searchKey, displayName: displayRoadName, corridors: [] };
      roadMap.set(searchKey, road);
    } else if (
      displayRoadName !== road.displayName &&
      displayRoadName.normalize("NFC") !== displayRoadName.normalize("NFD") &&
      road.displayName.normalize("NFC") === road.displayName.normalize("NFD")
    ) {
      // Prefer macron-bearing official LINZ display spelling when both variants exist
      road.displayName = displayRoadName;
    }

    let corridor = road.corridors.find(
      (c) => c.suburbId === subMeta.id && c.typeId === typeId,
    );
    if (!corridor) {
      corridor = { suburbId: subMeta.id, typeId, numbers: [] };
      road.corridors.push(corridor);
    }

    const parsedNum = Number.parseInt(String(row.address_number), 10);
    const num =
      !Number.isNaN(parsedNum) && parsedNum >= 0 && parsedNum <= 65535
        ? parsedNum
        : 0;
    const suffixStr = String(row.address_number_suffix || "")
      .trim()
      .toUpperCase();
    const suffix = suffixStr.length > 0 ? suffixStr.charCodeAt(0) : 0;
    const unit = Number.parseInt(String(row.unit), 10) || 0;

    corridor.numbers.push({
      num,
      suffix,
      unit: unit <= 255 ? unit : 0,
      lon,
      lat,
    });
  }

  // Sort strictly by UTF-16 code-unit order on folded ASCII keys to match reader binary search (<)
  const sortedRoadNames = Array.from(roadMap.values()).sort((a, b) =>
    a.searchKey < b.searchKey ? -1 : a.searchKey > b.searchKey ? 1 : 0,
  );

  let totalCorridors = 0;
  let totalAddresses = 0;
  for (const r of sortedRoadNames) {
    totalCorridors += r.corridors.length;
    for (const c of r.corridors) totalAddresses += c.numbers.length;
  }

  console.log(
    `✅ Extracted ${sortedRoadNames.length.toLocaleString()} unique road names.`,
  );
  console.log(
    `✅ Extracted ${totalCorridors.toLocaleString()} unique neighborhood corridors.`,
  );
  console.log(
    `✅ Extracted ${suburbMap.size.toLocaleString()} unique localities.`,
  );

  // 4. Emit suburbs.bin (16 bytes per entry, sorted by id)
  const SUBURB_ENTRY_SIZE = 16;
  const suburbsBuf = Buffer.alloc(suburbMap.size * SUBURB_ENTRY_SIZE);
  const sortedSuburbs = Array.from(suburbMap.values()).sort(
    (a, b) => a.id - b.id,
  );

  let subBufOffset = 0;
  for (const s of sortedSuburbs) {
    const sOff = internString(s.suburb);
    const cOff = internString(s.city);
    const tOff = internString(s.ta);

    suburbsBuf.writeUInt16LE(s.id, subBufOffset + 0);
    suburbsBuf.writeUInt16LE(0, subBufOffset + 2); // padding
    suburbsBuf.writeUInt32LE(sOff, subBufOffset + 4);
    suburbsBuf.writeUInt32LE(cOff, subBufOffset + 8);
    suburbsBuf.writeUInt32LE(tOff, subBufOffset + 12);
    subBufOffset += SUBURB_ENTRY_SIZE;
  }

  // 5. Emit road_names.bin (10 bytes), corridors.bin (16 bytes), numbers.bin (8 bytes)
  const ROAD_NAME_ENTRY_SIZE = 10;
  const CORRIDOR_ENTRY_SIZE = 16;
  const NUMBER_ENTRY_SIZE = 8;

  const roadNamesBuf = Buffer.alloc(
    sortedRoadNames.length * ROAD_NAME_ENTRY_SIZE,
  );
  const corridorsBuf = Buffer.alloc(totalCorridors * CORRIDOR_ENTRY_SIZE);
  const numbersBuf = Buffer.alloc(totalAddresses * NUMBER_ENTRY_SIZE);

  let roadNamesOffset = 0;
  let corridorsOffset = 0;
  let numbersOffset = 0;
  let corridorIndexCounter = 0;

  for (const r of sortedRoadNames) {
    const nameOff = internString(r.displayName);
    const nameLen = Buffer.byteLength(r.displayName, "utf8");
    const corridorCount = Math.min(r.corridors.length, 255);
    const startCorridorIndex = corridorIndexCounter;

    // Write road_names.bin entry (10 bytes)
    roadNamesBuf.writeUInt32LE(nameOff, roadNamesOffset + 0);
    roadNamesBuf.writeUInt8(nameLen, roadNamesOffset + 4);
    roadNamesBuf.writeUInt8(corridorCount, roadNamesOffset + 5);
    roadNamesBuf.writeUInt32LE(startCorridorIndex, roadNamesOffset + 6);
    roadNamesOffset += ROAD_NAME_ENTRY_SIZE;

    // Process each physical corridor sharing this name
    for (const c of r.corridors) {
      c.numbers.sort(
        (a, b) => a.num - b.num || a.suffix - b.suffix || a.unit - b.unit,
      );

      let sumLon = 0;
      let sumLat = 0;
      let maxNum = 0;
      const count = Math.min(c.numbers.length, 65535);

      for (let i = 0; i < count; i++) {
        sumLon += c.numbers[i].lon;
        sumLat += c.numbers[i].lat;
        if (c.numbers[i].num > maxNum) maxNum = c.numbers[i].num;
      }

      const centroidLon = count > 0 ? sumLon / count : 174.0;
      const centroidLat = count > 0 ? sumLat / count : -41.0;

      // Quantize centroid to uint16 (NZ bbox incl. Chatham Islands: Lon 166-184° wrapped, Lat -48 to -34°)
      const qLon = Math.max(
        0,
        Math.min(65535, Math.round(((centroidLon - 166.0) / 18.0) * 65535)),
      );
      const qLat = Math.max(
        0,
        Math.min(65535, Math.round(((centroidLat - -48.0) / 14.0) * 65535)),
      );

      // Compute leaf deltas relative to the decoded quantized centroid to eliminate quantization drift
      const decodedCentroidLon = 166.0 + (qLon / 65535.0) * 18.0;
      const decodedCentroidLat = -48.0 + (qLat / 65535.0) * 14.0;

      const leafStartByte = numbersOffset;

      // Pack 8-byte address structs
      for (let i = 0; i < count; i++) {
        const item = c.numbers[i];
        const dx = Math.max(
          -32768,
          Math.min(
            32767,
            Math.round((item.lon - decodedCentroidLon) / 0.00001),
          ),
        );
        const dy = Math.max(
          -32768,
          Math.min(
            32767,
            Math.round((item.lat - decodedCentroidLat) / 0.00001),
          ),
        );

        numbersBuf.writeUInt16LE(item.num, numbersOffset + 0);
        numbersBuf.writeUInt8(item.suffix, numbersOffset + 2);
        numbersBuf.writeUInt8(item.unit, numbersOffset + 3);
        numbersBuf.writeInt16LE(dx, numbersOffset + 4);
        numbersBuf.writeInt16LE(dy, numbersOffset + 6);
        numbersOffset += NUMBER_ENTRY_SIZE;
      }

      // Write corridors.bin entry (16 bytes aligned)
      // +10 stores maxNum (uint16) in the previously unused padding slot
      corridorsBuf.writeUInt16LE(c.suburbId, corridorsOffset + 0);
      corridorsBuf.writeUInt8(c.typeId, corridorsOffset + 2);
      corridorsBuf.writeUInt8(0, corridorsOffset + 3); // flags
      corridorsBuf.writeUInt16LE(count, corridorsOffset + 4);
      corridorsBuf.writeUInt16LE(qLon, corridorsOffset + 6);
      corridorsBuf.writeUInt16LE(qLat, corridorsOffset + 8);
      corridorsBuf.writeUInt16LE(maxNum, corridorsOffset + 10);
      corridorsBuf.writeUInt32LE(leafStartByte, corridorsOffset + 12);

      corridorsOffset += CORRIDOR_ENTRY_SIZE;
      corridorIndexCounter++;
    }
  }

  // 6. Final string pool, manifest (with byte lengths & SHA-256 checksums) & LINZ attribution
  const finalStringsBuf = Buffer.concat(stringPoolBuffers);
  const finalNumbersBuf = numbersBuf.subarray(0, numbersOffset);
  const attributionBuf = Buffer.from(LINZ_ATTRIBUTION, "utf8");

  const sha256 = (buf: Buffer | Uint8Array) =>
    crypto.createHash("sha256").update(buf).digest("hex");

  fs.writeFileSync(path.join(outDir, "suburbs.bin"), suburbsBuf);
  fs.writeFileSync(path.join(outDir, "road_names.bin"), roadNamesBuf);
  fs.writeFileSync(path.join(outDir, "corridors.bin"), corridorsBuf);
  fs.writeFileSync(path.join(outDir, "numbers.bin"), finalNumbersBuf);
  fs.writeFileSync(path.join(outDir, "strings.bin"), finalStringsBuf);
  fs.writeFileSync(path.join(outDir, "LINZ_ATTRIBUTION.txt"), attributionBuf);

  const reverseTypeMap = Object.fromEntries(
    Array.from(roadTypeMap.entries()).map(([k, v]) => [v, k]),
  );

  const now = new Date();
  const defaultDataVersion = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-LINZ`;

  const manifest: Record<string, unknown> = {
    version: "3.2",
    data_version: options.dataVersion || defaultDataVersion,
    ...(options.artifactPrefix
      ? { artifact_prefix: options.artifactPrefix.replace(/^\/|\/$/g, "") }
      : {}),
    created_at: now.toISOString(),
    lon_min: 166.0,
    lon_span: 18.0,
    lat_min: -48.0,
    lat_span: 14.0,
    road_names_count: sortedRoadNames.length,
    corridors_count: totalCorridors,
    suburbs_count: suburbMap.size,
    addresses_count: totalAddresses,
    road_name_entry_bytes: ROAD_NAME_ENTRY_SIZE,
    corridor_entry_bytes: CORRIDOR_ENTRY_SIZE,
    number_entry_bytes: NUMBER_ENTRY_SIZE,
    files: {
      "road_names.bin": { bytes: roadNamesBuf.byteLength, sha256: sha256(roadNamesBuf) },
      "corridors.bin": { bytes: corridorsBuf.byteLength, sha256: sha256(corridorsBuf) },
      "suburbs.bin": { bytes: suburbsBuf.byteLength, sha256: sha256(suburbsBuf) },
      "strings.bin": { bytes: finalStringsBuf.byteLength, sha256: sha256(finalStringsBuf) },
      "numbers.bin": { bytes: finalNumbersBuf.byteLength, sha256: sha256(finalNumbersBuf) },
      "LINZ_ATTRIBUTION.txt": { bytes: attributionBuf.byteLength, sha256: sha256(attributionBuf) },
    },
    street_type_map: reverseTypeMap,
  };

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );

  console.timeEnd("⏱️  Total Normalized Build Time");
  console.log("\n📦 Generated Artifact Sizes:");
  console.log(
    `  - road_names.bin : ${(roadNamesBuf.byteLength / 1024).toFixed(2)} KB (${sortedRoadNames.length.toLocaleString()} unique road names)`,
  );
  console.log(
    `  - corridors.bin  : ${(corridorsBuf.byteLength / 1024).toFixed(2)} KB (${totalCorridors.toLocaleString()} corridors)`,
  );
  console.log(
    `  - suburbs.bin    : ${(suburbsBuf.byteLength / 1024).toFixed(2)} KB (${suburbMap.size.toLocaleString()} localities)`,
  );
  console.log(
    `  - strings.bin    : ${(finalStringsBuf.byteLength / 1024).toFixed(2)} KB`,
  );
  console.log(
    `  - numbers.bin    : ${(numbersOffset / 1024 / 1024).toFixed(2)} MB (${totalAddresses.toLocaleString()} addresses)`,
  );
}
