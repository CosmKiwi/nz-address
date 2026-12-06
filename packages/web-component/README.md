# @cosmkiwi/nz-address-elements

Zero-dependency vanilla Web Component (`<nz-address-search>`) for New Zealand address autocomplete — works in **React, Vue, Angular, Astro, and plain HTML**. Powered by [`@cosmkiwi/nz-address`](https://www.npmjs.com/package/@cosmkiwi/nz-address) (2.43M+ LINZ addresses, zero API keys).

* **Live demo:** https://cosm.kiwi/nz-address/
* **GitHub:** https://github.com/CosmKiwi/nz-address

## Install

```bash
bun add @cosmkiwi/nz-address-elements
# or: npm install @cosmkiwi/nz-address-elements
```

Or drop the standalone 32 KB browser bundle straight into plain HTML:

```html
<nz-address-search id="addr"></nz-address-search>
<script type="module" src="https://cosm.kiwi/nz-address/nz-address-search.bundle.js"></script>
<script type="module">
  document.getElementById("addr").addEventListener("select", (e) => {
    console.log(e.detail); // { fullAddress, streetAddress, suburb, cityOrTa, lat, lon, ... }
  });
</script>
```

## Module Usage (React / Vue / Vite)

```ts
import "@cosmkiwi/nz-address-elements";
```

```html
<nz-address-search
  cdn-url="https://cosm.kiwi/nz-address/data"
  placeholder="Enter a New Zealand address..."
  max-results="8"
  min-verify-chars="3"
  probe-limit="16"
></nz-address-search>
```

## Attributes & Events

* **Attributes:** `cdn-url`, `placeholder`, `value`, `max-results` (default `8`), `min-verify-chars` (default `3`), `probe-limit` (default `16`), `disabled`.
* **Events:**
  * `select` — `CustomEvent<ResolvedAddress>` fired when a verified LINZ address is chosen.
  * `telemetry` — `CustomEvent<NZAddressTelemetryEventDetail>` with Stage 1 ms & Stage 2 Range bytes.
* **Theming:** Uses Shadow DOM with CSS custom properties (`--nz-addr-bg`, `--nz-addr-fg`, `--nz-addr-border`, `--nz-addr-accent`, `--nz-addr-muted`, `--nz-addr-hover-bg`, `--nz-addr-radius`, `--nz-addr-font`).

## Licensing & LINZ Attribution

* **Code:** MIT License
* **Address Data:** Land Information New Zealand (LINZ) Data Service (`NZ Addresses`, Layer ID `123113`), **CC BY 4.0** Crown Copyright.
