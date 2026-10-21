import { BinaryIndexReader } from "./reader.js";
import { fetchByteRange } from "./range.js";
import type { CorridorResult, AddressLeaf, NZAddressOptions } from "./types.js";

const DEFAULT_CDN = "https://data.cosmkiwi.nz/nz-address/v1";

export class NZAddressSearch {
  private cdnUrl: string;
  private reader: BinaryIndexReader | null = null;
  private preloadedNumbers: ArrayBuffer | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(options: NZAddressOptions = {}) {
    this.cdnUrl = (options.cdnUrl || DEFAULT_CDN).replace(/\/$/, "");

    if (options.buffers) {
      this.reader = new BinaryIndexReader(
        options.buffers.roadNames,
        options.buffers.corridors,
        options.buffers.suburbs,
        options.buffers.strings,
        options.buffers.manifest,
      );
      this.preloadedNumbers = options.buffers.numbers || null;
    }
  }

  async init(): Promise<void> {
    if (this.reader) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const [roadNames, corridors, suburbs, strings, manifest] =
        await Promise.all([
          fetch(`${this.cdnUrl}/road_names.bin`).then((r) => r.arrayBuffer()),
          fetch(`${this.cdnUrl}/corridors.bin`).then((r) => r.arrayBuffer()),
          fetch(`${this.cdnUrl}/suburbs.bin`).then((r) => r.arrayBuffer()),
          fetch(`${this.cdnUrl}/strings.bin`).then((r) => r.arrayBuffer()),
          fetch(`${this.cdnUrl}/manifest.json`).then((r) => r.json()),
        ]);

      this.reader = new BinaryIndexReader(
        roadNames,
        corridors,
        suburbs,
        strings,
        manifest,
      );
    })();

    return this.initPromise;
  }

  /**
   * Stage 1: In-memory O(log N) prefix search for street corridors.
   * Latency: < 0.5 ms
   */
  async findCorridors(
    query: string,
    maxResults = 8,
  ): Promise<CorridorResult[]> {
    await this.init();
    return this.reader!.searchRoads(query, maxResults);
  }

  /**
   * Stage 2: Slices numbers for a selected corridor via an HTTP Range Request (206 Partial Content).
   * Payload: ~400 B - 2 KB
   */
  async loadNumbers(corridor: CorridorResult): Promise<AddressLeaf[]> {
    const ENTRY_SIZE = 8;
    const startByte = corridor.leafOffset;
    const byteLength = corridor.leafCount * ENTRY_SIZE;

    if (this.preloadedNumbers) {
      const slice = this.preloadedNumbers.slice(
        startByte,
        startByte + byteLength,
      );
      return BinaryIndexReader.unpackLeaves(slice, corridor);
    }

    const arrayBuffer = await fetchByteRange({
      url: `${this.cdnUrl}/numbers.bin`,
      startByte,
      byteLength,
    });

    return BinaryIndexReader.unpackLeaves(arrayBuffer, corridor);
  }
}
