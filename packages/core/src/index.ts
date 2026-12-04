export { NZAddressSearch } from "./client.js";
export {
  NZ_LOCALITY_ALIASES,
  STREET_TYPE_ABBREVIATIONS,
  boundedEditDistance,
  foldText,
  formatCorridorLocality,
  formatCorridorStreet,
  haversineMeters,
  matchLeaves,
  normalizeRoadQuery,
  parseAddressQuery,
  resolveAddress,
} from "./query.js";
export { BinaryIndexReader } from "./reader.js";
export type {
  AddressLeaf,
  CorridorResult,
  LeafMatchResult,
  LoadNumbersResult,
  NZAddressOptions,
  ParsedAddressNumber,
  ParsedAddressQuery,
  ResolvedAddress,
  ReverseGeocodeMatch,
  ReverseGeocodeOptions,
  ReverseGeocodeResult,
  SearchCorridorsOptions,
  SmartSearchResult,
} from "./types.js";
