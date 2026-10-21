// scripts/verify_index.ts
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve("./search_index");

const roadNamesBuf = new DataView(
  fs.readFileSync(path.join(dir, "road_names.bin")).buffer,
);
const corridorsBuf = new DataView(
  fs.readFileSync(path.join(dir, "corridors.bin")).buffer,
);
const suburbsBuf = new DataView(
  fs.readFileSync(path.join(dir, "suburbs.bin")).buffer,
);
const stringsBuf = fs.readFileSync(path.join(dir, "strings.bin"));
const numbersBuf = fs.readFileSync(path.join(dir, "numbers.bin"));
const manifest = JSON.parse(
  fs.readFileSync(path.join(dir, "manifest.json"), "utf8"),
);

const decoder = new TextDecoder("utf8");

function readString(offset: number): string {
  let end = offset;
  while (stringsBuf[end] !== 0 && end < stringsBuf.length) end++;
  return decoder.decode(stringsBuf.subarray(offset, end));
}

function getRoad(index: number) {
  const off = index * 10;
  const nameOff = roadNamesBuf.getUint32(off, true);
  const nameLen = roadNamesBuf.getUint8(off + 4);
  const corridorCount = roadNamesBuf.getUint8(off + 5);
  const corridorStartIndex = roadNamesBuf.getUint32(off + 6, true);
  const name = decoder.decode(stringsBuf.subarray(nameOff, nameOff + nameLen));
  return { name, corridorCount, corridorStartIndex };
}

function getSuburb(id: number) {
  const off = (id - 1) * 16;
  const suburb = readString(suburbsBuf.getUint32(off + 4, true));
  const city = readString(suburbsBuf.getUint32(off + 8, true));
  const ta = readString(suburbsBuf.getUint32(off + 12, true));
  return { suburb, cityOrTa: city || ta };
}

// Stage 1: Fast O(log N) prefix bisection search
function searchRoads(query: string) {
  const q = query.trim().toLowerCase();
  const roadCount = roadNamesBuf.byteLength / 10;
  let low = 0;
  let high = roadCount - 1;
  let matchIdx = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const { name } = getRoad(mid);
    if (name.startsWith(q)) {
      matchIdx = mid;
      high = mid - 1; // find earliest match
    } else if (name < q) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (matchIdx === -1) return [];

  const results = [];
  for (let i = matchIdx; i < roadCount; i++) {
    const road = getRoad(i);
    if (!road.name.startsWith(q)) break;

    for (let c = 0; c < road.corridorCount; c++) {
      const cOff = (road.corridorStartIndex + c) * 16;
      const suburbId = corridorsBuf.getUint16(cOff + 0, true);
      const typeId = corridorsBuf.getUint8(cOff + 2);
      const leafCount = corridorsBuf.getUint16(cOff + 4, true);
      const qLon = corridorsBuf.getUint16(cOff + 6, true);
      const qLat = corridorsBuf.getUint16(cOff + 8, true);
      const leafOffset = corridorsBuf.getUint32(cOff + 12, true);

      const centroidLon = 166.0 + (qLon / 65535.0) * 13.0;
      const centroidLat = -48.0 + (qLat / 65535.0) * 14.0;
      const meta = getSuburb(suburbId);

      results.push({
        roadName: road.name,
        roadType: manifest.street_type_map[typeId] || "",
        suburb: meta.suburb,
        cityOrTa: meta.cityOrTa,
        leafCount,
        leafOffset,
        centroidLon,
        centroidLat,
      });
    }
  }
  return results;
}

// Stage 2: Slicing numbers for selected corridor
function getNumbers(corridor: {
  leafOffset: number;
  leafCount: number;
  centroidLon: number;
  centroidLat: number;
}) {
  const slice = numbersBuf.subarray(
    corridor.leafOffset,
    corridor.leafOffset + corridor.leafCount * 8,
  );
  const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
  const list = [];

  for (let i = 0; i < corridor.leafCount; i++) {
    const off = i * 8;
    const num = view.getUint16(off + 0, true);
    const suffixCode = view.getUint8(off + 2);
    const unit = view.getUint8(off + 3);
    const dx = view.getInt16(off + 4, true);
    const dy = view.getInt16(off + 6, true);

    const suffix = suffixCode > 0 ? String.fromCharCode(suffixCode) : "";
    const label = `${unit > 0 ? unit + "/" : ""}${num}${suffix}`;
    const lon = corridor.centroidLon + dx * 0.00001;
    const lat = corridor.centroidLat + dy * 0.00001;

    list.push({ label, lon: lon.toFixed(6), lat: lat.toFixed(6) });
  }
  return list;
}

// Run test searches
console.time("⚡ In-memory Road Search ('oriental')");
const matches = searchRoads("oriental");
console.timeEnd("⚡ In-memory Road Search ('oriental')");

console.log(`\nFound ${matches.length} corridor(s) for "oriental":`);
for (const m of matches.slice(0, 5)) {
  console.log(
    `  - ${m.roadName} ${m.roadType} in ${m.suburb}, ${m.cityOrTa} (${m.leafCount} addresses, centroid: ${m.centroidLon.toFixed(4)}, ${m.centroidLat.toFixed(4)})`,
  );
}

if (matches.length > 0) {
  const selected = matches[0];
  console.time(`⚡ Range Unpack (${selected.roadName})`);
  const numbers = getNumbers(selected);
  console.timeEnd(`⚡ Range Unpack (${selected.roadName})`);
  console.log(
    `\nSample properties on ${selected.roadName} (showing first 6 of ${numbers.length}):`,
  );
  console.table(numbers.slice(0, 6));
}
