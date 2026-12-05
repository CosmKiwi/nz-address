export interface CorridorResult {
  id: number;
  roadName: string;
  roadType: string;
  suburb: string;
  cityOrTa: string;
  leafCount: number;
  leafOffset: number;
  maxNum: number;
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

export interface ParsedAddressNumber {
  raw: string;
  unit?: number;
  num: number;
  suffix?: string;
}

export interface ParsedAddressQuery {
  raw: string;
  numberPart: ParsedAddressNumber | null;
  roadQuery: string;
}

export interface LeafMatchResult {
  exact: AddressLeaf | null;
  matches: AddressLeaf[];
  isNearestFallback: boolean;
}

export interface ResolvedAddress {
  fullAddress: string;
  streetAddress: string;
  suburb: string;
  cityOrTa: string;
  corridor: CorridorResult;
  leaf: AddressLeaf;
  lon: number;
  lat: number;
}

export interface ReverseGeocodeMatch {
  address: ResolvedAddress;
  distanceMeters: number;
}

export interface ReverseGeocodeOptions {
  /** Maximum number of nearest addresses to return (default 5). */
  maxResults?: number;
  /** Number of nearest corridor centroids to Range-fetch (default 5). */
  probeCorridors?: number;
  /** Optional maximum distance cutoff in metres (default 5000). */
  maxDistanceMeters?: number;
}

export interface ReverseGeocodeResult {
  lat: number;
  lon: number;
  matches: ReverseGeocodeMatch[];
  outOfCoverage?: boolean;
  telemetry: {
    stage1Ms: number;
    stage2Ms: number;
    rangeBytes: number;
    corridorsProbed: number;
  };
}

export interface SearchCorridorsOptions {
  maxResults?: number;
  minMaxNum?: number;
  /** Enable typo and mid-string fallback when exact prefix search finds 0 matches (default true). */
  fuzzyFallback?: boolean;
}

export type MatchType = "exact" | "normalized" | "prefix" | "fuzzy" | "none";
export type NumberMatchType = "exact" | "prefix" | "nearest" | "none";

export interface SmartSearchResult {
  parsed: ParsedAddressQuery;
  corridors: CorridorResult[];
  matchType: MatchType;
  durationMs: number;
}

export interface LoadNumbersResult {
  leaves: AddressLeaf[];
  byteLength: number;
  fromCache: boolean;
  durationMs: number;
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
