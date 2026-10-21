import type { CorridorResult, AddressLeaf } from "./types.js";

export class BinaryIndexReader {
  private roadNamesBuf: DataView;
  private corridorsBuf: DataView;
  private suburbsBuf: DataView;
  private stringsBuf: Uint8Array;
  private manifest: any;
  private roadNameCount: number;
  private decoder = new TextDecoder("utf-8");

  constructor(
    roadNames: ArrayBuffer,
    corridors: ArrayBuffer,
    suburbs: ArrayBuffer,
    strings: ArrayBuffer,
    manifest: any,
  ) {
    this.roadNamesBuf = new DataView(roadNames);
    this.corridorsBuf = new DataView(corridors);
    this.suburbsBuf = new DataView(suburbs);
    this.stringsBuf = new Uint8Array(strings);
    this.manifest = manifest;
    this.roadNameCount = roadNames.byteLength / 10;
  }

  private readString(offset: number): string {
    let end = offset;
    while (this.stringsBuf[end] !== 0 && end < this.stringsBuf.length) end++;
    return this.decoder.decode(this.stringsBuf.subarray(offset, end));
  }

  private getSuburb(id: number) {
    if (id === 0) return { suburb: "New Zealand", cityOrTa: "" };
    const offset = (id - 1) * 16;
    const suburb = this.readString(this.suburbsBuf.getUint32(offset + 4, true));
    const city = this.readString(this.suburbsBuf.getUint32(offset + 8, true));
    const ta = this.readString(this.suburbsBuf.getUint32(offset + 12, true));
    return { suburb, cityOrTa: city || ta };
  }

  private getRoadName(index: number) {
    const offset = index * 10;
    const nameOff = this.roadNamesBuf.getUint32(offset + 0, true);
    const nameLen = this.roadNamesBuf.getUint8(offset + 4);
    const corridorCount = this.roadNamesBuf.getUint8(offset + 5);
    const corridorStartIndex = this.roadNamesBuf.getUint32(offset + 6, true);
    const name = this.decoder.decode(
      this.stringsBuf.subarray(nameOff, nameOff + nameLen),
    );
    return { name, corridorCount, corridorStartIndex };
  }

  searchRoads(query: string, maxResults = 10): CorridorResult[] {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];

    let low = 0;
    let high = this.roadNameCount - 1;
    let matchIdx = -1;

    // Binary search for earliest matching prefix
    while (low <= high) {
      const mid = (low + high) >> 1;
      const { name } = this.getRoadName(mid);
      if (name.startsWith(q)) {
        matchIdx = mid;
        high = mid - 1;
      } else if (name < q) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (matchIdx === -1) return [];

    const results: CorridorResult[] = [];
    for (let i = matchIdx; i < this.roadNameCount; i++) {
      const road = this.getRoadName(i);
      if (!road.name.startsWith(q)) break;

      for (let c = 0; c < road.corridorCount; c++) {
        const cOffset = (road.corridorStartIndex + c) * 16;
        const suburbId = this.corridorsBuf.getUint16(cOffset + 0, true);
        const typeId = this.corridorsBuf.getUint8(cOffset + 2);
        const leafCount = this.corridorsBuf.getUint16(cOffset + 4, true);
        const qLon = this.corridorsBuf.getUint16(cOffset + 6, true);
        const qLat = this.corridorsBuf.getUint16(cOffset + 8, true);
        const leafOffset = this.corridorsBuf.getUint32(cOffset + 12, true);

        const centroidLon = 166.0 + (qLon / 65535.0) * 13.0;
        const centroidLat = -48.0 + (qLat / 65535.0) * 14.0;
        const meta = this.getSuburb(suburbId);
        const roadType = this.manifest.street_type_map?.[typeId] || "";

        results.push({
          id: road.corridorStartIndex + c,
          roadName: road.name,
          roadType,
          suburb: meta.suburb,
          cityOrTa: meta.cityOrTa,
          leafCount,
          leafOffset,
          centroidLon,
          centroidLat,
        });
      }
    }

    // Sort by property density so primary corridors rank above minor spurs
    return results
      .sort((a, b) => b.leafCount - a.leafCount)
      .slice(0, maxResults);
  }

  static unpackLeaves(
    buffer: ArrayBuffer | Uint8Array,
    corridor: { centroidLon: number; centroidLat: number; leafCount: number },
  ): AddressLeaf[] {
    const view =
      buffer instanceof DataView
        ? buffer
        : buffer instanceof Uint8Array
          ? new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
          : new DataView(buffer);

    const leaves: AddressLeaf[] = [];
    const count = corridor.leafCount;

    for (let i = 0; i < count; i++) {
      const off = i * 8;
      const num = view.getUint16(off + 0, true);
      const suffixCode = view.getUint8(off + 2);
      const unit = view.getUint8(off + 3);
      const dx = view.getInt16(off + 4, true);
      const dy = view.getInt16(off + 6, true);

      const suffix = suffixCode > 0 ? String.fromCharCode(suffixCode) : "";
      const label = `${unit > 0 ? unit + "/" : ""}${num}${suffix}`;

      leaves.push({
        label,
        unit,
        num,
        suffix,
        lon: Number((corridor.centroidLon + dx * 0.00001).toFixed(6)),
        lat: Number((corridor.centroidLat + dy * 0.00001).toFixed(6)),
      });
    }

    return leaves;
  }
}
