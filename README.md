# @cosmkiwi/nz-address

**Zero-API-key New Zealand address infrastructure** — low-latency street search, geocoding, reverse geocoding, and MCP spatial lookup backed by **2.43M LINZ addresses**, static binary indexes (~1.9 MB street index + 18.5 MB `numbers.bin`), and HTTP `206 Partial Content` byte-range requests.

* **Stage 1 (Corridor Search):** `< 0.5 ms` in-memory `O(log N)` binary search over all NZ streets.
* **Stage 2 (Address & Coordinate Resolution):** Single HTTP `206` Range request (~240 B – 2 KB) for exact street numbers and WGS84 coordinates.
* **Atomic Monthly Releases:** Binary artifacts are published under immutable versioned prefixes (`max-age=31536000, immutable`) referenced by a short-cached `manifest.json` (`max-age=300`) so clients never mix mismatched indexes and byte offsets.

Live demo & reference: **https://cosm.kiwi/nz-address/**

## Packages

| Package | Description |
|---|---|
| [`@cosmkiwi/nz-address`](./packages/core) | Zero-dependency binary reader, smart NZ query parser, fuzzy/typo fallback, reverse geocoder, and HTTP Range client. |
| [`@cosmkiwi/nz-address-svelte`](./packages/svelte) | Svelte 5 Single Smart Input autocomplete component (`<AddressComplete />`). |
| [`@cosmkiwi/nz-address-elements`](./packages/web-component) | Zero-dependency vanilla Web Component (`<nz-address-search>`) for React, Vue, Astro, and plain HTML. |
| [`@cosmkiwi/nz-address-pack`](./packages/packer) | Bun + Polars ETL CLI that packs the LINZ NZ Addresses CSV into the 5 static binary files. |
| [`@cosmkiwi/nz-address-worker`](./packages/worker) | Cloudflare Worker serving the R2 Range mirror, Edge REST API (`/api/search`, `/api/reverse`), and MCP endpoint (`/mcp`). |

---

## Quick Start

### 1. Core JS / TS (`@cosmkiwi/nz-address`)

```ts
import { NZAddressSearch, matchLeaves, resolveAddress } from "@cosmkiwi/nz-address";

const nz = new NZAddressSearch(); // defaults to https://cosm.kiwi/nz-address/data

// Stage 1: In-memory O(log N) corridor search (<0.5 ms)
const { parsed, corridors } = await nz.search("55 Cable St Wellington");

// Stage 2: HTTP 206 Range fetch for street numbers (~600 B - 2 KB)
const leaves = await nz.loadNumbers(corridors[0]);
const { exact } = matchLeaves(leaves, parsed.numberPart!);
const address = resolveAddress(corridors[0], exact!);
// -> { fullAddress: "55 Cable Street, Te Aro, Wellington", lat: -41.290659, lon: 174.78167, ... }

// Reverse geocode (lat, lon -> nearest LINZ address + distance in metres)
const nearest = await nz.reverseGeocode(-41.290659, 174.78167);
```

### 2. Svelte 5 (`@cosmkiwi/nz-address-svelte`)

```svelte
<script lang="ts">
  import { AddressComplete, type ResolvedAddress } from "@cosmkiwi/nz-address-svelte";

  let value = $state("");
  function handleSelect(address: ResolvedAddress) {
    console.log(address.fullAddress, address.lat, address.lon);
  }
</script>

<AddressComplete bind:value onSelect={handleSelect} />
```

### 3. Vanilla HTML / React / Vue (`@cosmkiwi/nz-address-elements`)

```html
<nz-address-search id="addr"></nz-address-search>
<script type="module" src="https://cosm.kiwi/nz-address/nz-address-search.bundle.js"></script>
<script type="module">
  document.getElementById("addr").addEventListener("select", (e) => {
    console.log(e.detail); // { fullAddress, streetAddress, suburb, cityOrTa, lat, lon, ... }
  });
</script>
```

### 4. Edge REST API & MCP Server (`https://cosm.kiwi/nz-address`)

For server-to-server callers, ultra-lightweight mobile pages, or AI agents that need grounded NZ coordinates without downloading the client index:

```bash
# Forward search & geocode
curl "https://cosm.kiwi/nz-address/api/search?q=55+Cable+Street+Wellington"

# Reverse geocode (lat, lon -> nearest LINZ address + distance in metres)
curl "https://cosm.kiwi/nz-address/api/reverse?lat=-41.290659&lon=174.78167"
```

**MCP Endpoint (JSON-RPC 2.0 over HTTP):** `POST https://cosm.kiwi/nz-address/mcp`

Exposes three tools backed directly by R2 byte-range reads:
* `nz_address_search` — Search NZ street corridors and addresses (supports macrons, SH1/Mt/St/dual-city aliases, and typo fallback). Returns `exactMatch`, `roadMatchType`, and `numberMatchType`.
* `nz_address_geocode` — Resolve a NZ street address to LINZ WGS84 coordinates. Check `exactMatch: true` before auto-accepting; `prefix`, `nearest`, and `fuzzy` matches always return `exactMatch: false` and should be treated as suggestions.
* `nz_address_reverse_geocode` — Find the nearest LINZ street address(es) for any valid WGS84 `(lat, lon)` with straight-line distance in metres (short-circuits outside NZ coverage with 0 R2 reads).

```json
{
  "mcpServers": {
    "nz-address": {
      "url": "https://cosm.kiwi/nz-address/mcp"
    }
  }
}
```

---

## Hosting, Fair Use & Self-Hosting (BYO Bucket)

* **Public Mirror (`https://cosm.kiwi/nz-address/data`):** Provided free, **as-is, with no uptime SLA or support** for prototyping, personal projects, and low-to-medium traffic apps.
* **High-Volume / Production Apps:** Please mirror the 5 `.bin` files + `manifest.json` (from the latest GitHub Release or generated with `@cosmkiwi/nz-address-pack`) to your own Cloudflare R2, AWS S3, or static host with `Accept-Ranges: bytes` and CORS enabled, then pass `cdnUrl`:

```ts
const nz = new NZAddressSearch({
  cdnUrl: "https://assets.your-domain.nz/nz-address/v1",
});
```

---

## Limitations & Semantics

* **No NZ Postcodes:** LINZ `layer-123113` does not include postcodes (NZ Post licenses the PAF commercially). If your checkout flow requires verified NZ Postcodes or PO Boxes, a commercial provider is still needed.
* **Match Confidence (`exactMatch`, `roadMatchType`, `numberMatchType`):** Edge REST and MCP geocode responses separate Stage 1 road matching (`exact | normalized | fuzzy | none`) from Stage 2 house/unit matching (`exact | prefix | nearest | none`) and provide an authoritative `exactMatch` boolean (`true` only when the road is exact/normalized **and** the requested house/unit number matched verbatim). Prefix substitutions, nearest-number fallbacks, and fuzzy road guesses always return `exactMatch: false`.
* **Reverse Geocoding Semantics:** `reverseGeocode(lat, lon)` returns the nearest LINZ address points ranked by straight-line Haversine distance in metres — not parcel polygon containment. Note also that Stage 1 ranks corridors by centroid proximity, so on very long rural roads or State Highways, increasing `probeCorridors` or checking `distanceMeters` and candidate alternatives is recommended.

---

## Licensing & LINZ Data Attribution

* **Code:** [MIT License](./LICENSE)
* **Address Data:** Contains data sourced from the **Land Information New Zealand (LINZ) Data Service** (`NZ Addresses`, Layer ID `123113`), licensed for reuse under **Creative Commons Attribution 4.0 International (CC BY 4.0)**, Crown Copyright. Attribution to Land Information New Zealand must be retained when redistributing or using the address dataset.
