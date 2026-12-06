# @cosmkiwi/nz-address

Zero-dependency New Zealand address search, geocoding, and reverse geocoding engine backed by **2.43M+ LINZ addresses**, static binary indexes (~1.9 MB street index + 18.5 MB `numbers.bin`), and HTTP `206 Partial Content` byte-range requests.

* **Live demo:** https://cosm.kiwi/nz-address/
* **GitHub:** https://github.com/CosmKiwi/nz-address

## Install

```bash
bun add @cosmkiwi/nz-address
# or: npm install @cosmkiwi/nz-address
```

## Quick Start

```ts
import {
  NZAddressSearch,
  matchLeaves,
  resolveAddress,
} from "@cosmkiwi/nz-address";

// Defaults to the public mirror at https://cosm.kiwi/nz-address/data
// Pass { cdnUrl: "https://your-bucket.example.nz/nz-address/v1" } to self-host
const nz = new NZAddressSearch();

// Stage 1: In-memory O(log N) corridor search (<0.5 ms)
const { parsed, corridors, matchType } = await nz.search(
  "55 Cable St Wellington",
);

// Stage 2: HTTP 206 Range fetch for street numbers (~240 B – 2 KB)
const leaves = await nz.loadNumbers(corridors[0]);
const { exact } = matchLeaves(leaves, parsed.numberPart!);
const address = resolveAddress(corridors[0], exact!);
// -> { fullAddress: "55 Cable Street, Te Aro, Wellington", lat: -41.290659, lon: 174.78167, ... }

// Reverse geocode (WGS84 lat, lon -> nearest LINZ address + Haversine distance in metres)
const nearest = await nz.reverseGeocode(-41.290659, 174.78167);
```

## Features

* **Zero dependencies** — works in browsers, Node 18+, Bun, and Cloudflare Workers.
* **Single-box NZ query parsing** — supports house numbers, units (`2/14B`, `Unit 2, 14B`), macrons (`Māngere`, `Ōtāhuhu`), NZ shorthands (`SH10`, `Mt`, `Saint`, `Pde`, `Tce`), trailing dual city aliases (`Pōneke`, `Te Whanganui-a-Tara`, `Tāmaki Makaurau`, `Ōtautahi`), and typo fallback.
* **Atomic versioned snapshots** — reads `manifest.json` first and pins all `.bin` and Range requests to its immutable `artifact_prefix`.

## UI Packages

* **Svelte 5:** [`@cosmkiwi/nz-address-svelte`](https://www.npmjs.com/package/@cosmkiwi/nz-address-svelte)
* **Vanilla Web Component (React / Vue / Astro / HTML):** [`@cosmkiwi/nz-address-elements`](https://www.npmjs.com/package/@cosmkiwi/nz-address-elements)

## Licensing & LINZ Attribution

* **Code:** MIT License
* **Address Data:** Sourced from the Land Information New Zealand (LINZ) Data Service (`NZ Addresses`, Layer ID `123113`), licensed under **CC BY 4.0** (Crown Copyright). Attribution to LINZ must be retained.
