import { foldText, STREET_TYPE_ABBREVIATIONS } from "./query.js";
import type {
  AddressLeaf,
  CorridorResult,
  SearchCorridorsOptions,
} from "./types.js";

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
    return {
      name,
      foldedName: foldText(name),
      corridorCount,
      corridorStartIndex,
    };
  }

  private findFirstRoadIndex(foldedPrefix: string): number {
    let low = 0;
    let high = this.roadNameCount - 1;
    let matchIdx = -1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      const { foldedName } = this.getRoadName(mid);
      if (foldedName.startsWith(foldedPrefix)) {
        matchIdx = mid;
        high = mid - 1;
      } else if (foldedName < foldedPrefix) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return matchIdx;
  }

  private collectCorridors(
    foldedPrefix: string,
    matchIdx: number,
    extraTokens: string[],
    minMaxNum?: number,
  ): CorridorResult[] {
    const results: CorridorResult[] = [];
    const normalizedExtra = extraTokens.map((t) => {
      const f = foldText(t);
      return { raw: f, expanded: STREET_TYPE_ABBREVIATIONS[f] || f };
    });

    for (let i = matchIdx; i < this.roadNameCount; i++) {
      const road = this.getRoadName(i);
      if (!road.foldedName.startsWith(foldedPrefix)) break;

      // If there are extra tokens (like "parade", "wellington"), prefer exact road name match
      // or road name prefix match where remaining tokens match roadType / suburb / cityOrTa
      for (let c = 0; c < road.corridorCount; c++) {
        const cOffset = (road.corridorStartIndex + c) * 16;
        const suburbId = this.corridorsBuf.getUint16(cOffset + 0, true);
        const typeId = this.corridorsBuf.getUint8(cOffset + 2);
        const leafCount = this.corridorsBuf.getUint16(cOffset + 4, true);
        const qLon = this.corridorsBuf.getUint16(cOffset + 6, true);
        const qLat = this.corridorsBuf.getUint16(cOffset + 8, true);
        const maxNum = this.corridorsBuf.getUint16(cOffset + 10, true);
        const leafOffset = this.corridorsBuf.getUint32(cOffset + 12, true);

        // Zero-cost Stage 1 pruning using maxNum packed in corridors.bin
        if (minMaxNum && maxNum > 0 && maxNum < minMaxNum) {
          continue;
        }

        const meta = this.getSuburb(suburbId);
        const roadType = this.manifest.street_type_map?.[typeId] || "";

        if (normalizedExtra.length > 0) {
          const haystack = foldText(
            `${road.name} ${roadType} ${meta.suburb} ${meta.cityOrTa}`,
          );
          const allMatch = normalizedExtra.every(
            (tok) =>
              haystack.includes(tok.raw) || haystack.includes(tok.expanded),
          );
          if (!allMatch) continue;
        }

        const centroidLon = 166.0 + (qLon / 65535.0) * 13.0;
        const centroidLat = -48.0 + (qLat / 65535.0) * 14.0;

        results.push({
          id: road.corridorStartIndex + c,
          roadName: road.name,
          roadType,
          suburb: meta.suburb,
          cityOrTa: meta.cityOrTa,
          leafCount,
          leafOffset,
          maxNum,
          centroidLon,
          centroidLat,
        });
      }
    }

    return results;
  }

  searchRoads(
    query: string,
    maxResultsOrOptions: number | SearchCorridorsOptions = 10,
  ): CorridorResult[] {
    const maxResults =
      typeof maxResultsOrOptions === "number"
        ? maxResultsOrOptions
        : (maxResultsOrOptions.maxResults ?? 10);
    const minMaxNum =
      typeof maxResultsOrOptions === "number"
        ? undefined
        : maxResultsOrOptions.minMaxNum;

    const cleaned = foldText(query.replace(/,/g, " ").replace(/\s+/g, " "));
    if (cleaned.length < 2) return [];

    const tokens = cleaned.split(" ").filter(Boolean);
    let results: CorridorResult[] = [];

    // Try longest token prefix first so multi-word road names (e.g. "Mount Eden", "Te Atatu")
    // match directly, then fall back to shorter prefixes with remaining tokens as locality/type filters.
    for (let split = tokens.length; split >= 1; split--) {
      const roadPrefix = tokens.slice(0, split).join(" ");
      if (roadPrefix.length < 2) continue;

      const matchIdx = this.findFirstRoadIndex(roadPrefix);
      if (matchIdx === -1) continue;

      const extraTokens = tokens.slice(split);
      const candidates = this.collectCorridors(
        roadPrefix,
        matchIdx,
        extraTokens,
        minMaxNum,
      );

      if (candidates.length > 0) {
        results = candidates;
        break;
      }
    }

    // Sort by exact road name match first, then property density so primary corridors rank above spurs
    const firstToken = tokens[0];
    return results
      .sort((a, b) => {
        const aExact = foldText(a.roadName) === firstToken ? 1 : 0;
        const bExact = foldText(b.roadName) === firstToken ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.leafCount - a.leafCount;
      })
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
