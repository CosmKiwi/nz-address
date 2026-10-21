export interface CorridorResult {
  id: number;
  roadName: string;
  roadType: string;
  suburb: string;
  cityOrTa: string;
  leafCount: number;
  leafOffset: number;
  centroidLon: number;
  centroidLat: number;
}

export interface AddressLeaf {
  label: string;
  unit: number;
  num: number;
  suffix: string;
  lon: number;
  lat: number;
}

export interface NZAddressOptions {
  /**
   * Base URL where the 5 binary index files and manifest are hosted.
   * Defaults to the public Cloudflare R2 mirror.
   */
  cdnUrl?: string;
  /**
   * Provide preloaded ArrayBuffers directly (useful for Node, Bun, or offline test harnesses).
   */
  buffers?: {
    roadNames: ArrayBuffer;
    corridors: ArrayBuffer;
    suburbs: ArrayBuffer;
    strings: ArrayBuffer;
    manifest: any;
    numbers?: ArrayBuffer;
  };
}
