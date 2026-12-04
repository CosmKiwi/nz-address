export { NZAddressSearch } from "./client.js";
export {
  foldText,
  formatCorridorLocality,
  formatCorridorStreet,
  matchLeaves,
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
  SearchCorridorsOptions,
  SmartSearchResult,
} from "./types.js";
