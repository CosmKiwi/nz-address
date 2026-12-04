import type { NZAddressSearch, ResolvedAddress } from "@cosmkiwi/nz-address";

export interface AddressTelemetry {
  stage: "init" | "corridor-search" | "range-fetch";
  durationMs: number;
  byteLength?: number;
  fromCache?: boolean;
  resultCount?: number;
  query?: string;
}

export interface AddressCompleteProps {
  /** Base URL where the 5 binary index files and manifest are hosted. */
  cdnUrl?: string;
  /** Optional pre-configured NZAddressSearch instance. */
  client?: NZAddressSearch;
  /** Bound text value of the input. */
  value?: string;
  /** Input placeholder text. */
  placeholder?: string;
  /** Maximum corridor or number suggestions to display. */
  maxResults?: number;
  /** Speculatively Range-fetch numbers when <= 2 corridors match a numbered query. */
  speculativePrefetch?: boolean;
  /** Disable the input. */
  disabled?: boolean;
  /** Optional HTML id for the input element. */
  id?: string;
  /** Optional HTML name for form submission. */
  name?: string;
  /** Fired when a full address (with exact lat/lon) is selected. */
  onSelect?: (address: ResolvedAddress) => void;
  /** Optional telemetry callback for benchmarking latency & Range bytes. */
  onTelemetry?: (event: AddressTelemetry) => void;
}
