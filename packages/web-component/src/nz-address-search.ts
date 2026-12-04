import {
  NZAddressSearch,
  formatCorridorLocality,
  formatCorridorStreet,
  matchLeaves,
  resolveAddress,
  type AddressLeaf,
  type CorridorResult,
  type ParsedAddressQuery,
  type ResolvedAddress,
} from "@cosmkiwi/nz-address";

export interface NZAddressTelemetryEventDetail {
  stage: "init" | "corridor-search" | "range-fetch";
  durationMs: number;
  byteLength?: number;
  fromCache?: boolean;
  resultCount?: number;
  query?: string;
}

const STYLES = `
:host {
  display: block;
  width: 100%;
  font-family: var(--nz-addr-font, system-ui, -apple-system, sans-serif);
}

.root {
  position: relative;
  width: 100%;
}

.input-box {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  width: 100%;
  padding: 0.45rem 0.7rem;
  background: var(--nz-addr-bg, #ffffff);
  border: 1px solid var(--nz-addr-border, #cbd5e1);
  border-radius: var(--nz-addr-radius, 8px);
  box-sizing: border-box;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.input-box.is-focused,
.input-box:focus-within {
  border-color: var(--nz-addr-accent, #2563eb);
  box-shadow: 0 0 0 3px var(--nz-addr-focus-ring, rgba(37, 99, 235, 0.15));
}

.input-box.is-disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.18rem 0.5rem;
  border-radius: 999px;
  background: var(--nz-addr-chip-bg, #eff6ff);
  color: var(--nz-addr-chip-fg, #1d4ed8);
  font-size: 0.85rem;
  font-weight: 500;
  white-space: nowrap;
}

.chip-clear,
.clear-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 1.1rem;
  line-height: 1;
  padding: 0 0.15rem;
  opacity: 0.65;
}

.chip-clear:hover,
.clear-btn:hover {
  opacity: 1;
}

.input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--nz-addr-fg, #0f172a);
  font-size: var(--nz-addr-font-size, 0.95rem);
  line-height: 1.4;
}

.spinner {
  width: 1rem;
  height: 1rem;
  border: 2px solid var(--nz-addr-border, #cbd5e1);
  border-top-color: var(--nz-addr-accent, #2563eb);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
  flex-shrink: 0;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.dropdown {
  position: absolute;
  z-index: 50;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  max-height: 320px;
  overflow-y: auto;
  background: var(--nz-addr-bg, #ffffff);
  border: 1px solid var(--nz-addr-border, #cbd5e1);
  border-radius: var(--nz-addr-radius, 8px);
  box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.12);
  padding: 0.25rem;
}

.header {
  padding: 0.4rem 0.65rem 0.25rem;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--nz-addr-muted, #64748b);
}

.option {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.1rem;
  width: 100%;
  padding: 0.5rem 0.65rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: var(--nz-addr-fg, #0f172a);
  font-family: inherit;
}

.option.is-highlighted {
  background: var(--nz-addr-hover-bg, #f1f5f9);
}

.primary {
  font-size: 0.92rem;
  line-height: 1.3;
}

.secondary {
  font-size: 0.8rem;
  color: var(--nz-addr-muted, #64748b);
}

.count {
  opacity: 0.8;
}

.hint {
  padding: 0.65rem 0.75rem;
  font-size: 0.85rem;
  color: var(--nz-addr-muted, #64748b);
}

.error {
  margin-top: 0.35rem;
  font-size: 0.82rem;
  color: #dc2626;
}

.hidden {
  display: none !important;
}
`;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined"
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

export class NZAddressSearchElement extends BaseHTMLElement {
  static observedAttributes = [
    "cdn-url",
    "placeholder",
    "max-results",
    "speculative-prefetch",
    "disabled",
    "value",
  ];

  private _engine: NZAddressSearch | null = null;
  private _customClient: NZAddressSearch | null = null;

  private rootEl!: HTMLDivElement;
  private inputBoxEl!: HTMLDivElement;
  private chipEl!: HTMLSpanElement;
  private chipLabelEl!: HTMLSpanElement;
  private inputEl!: HTMLInputElement;
  private spinnerEl!: HTMLSpanElement;
  private clearBtnEl!: HTMLButtonElement;
  private errorEl!: HTMLDivElement;
  private dropdownEl!: HTMLDivElement;

  private _value = "";
  private isOpen = false;
  private isInitializing = false;
  private isLoadingNumbers = false;
  private errorMsg: string | null = null;

  private parsedQuery: ParsedAddressQuery | null = null;
  private corridors: CorridorResult[] = [];
  private activeCorridor: CorridorResult | null = null;
  private activeLeaves: AddressLeaf[] = [];
  private numberInput = "";
  private isNearestFallback = false;
  private inlineLeaves: {
    corridor: CorridorResult;
    leaves: AddressLeaf[];
    isNearestFallback: boolean;
  } | null = null;

  private highlightedIndex = 0;
  private searchSeq = 0;
  private mounted = false;

  constructor() {
    super();
    if (typeof this.attachShadow === "function") {
      this.attachShadow({ mode: "open" });
    }
  }

  get cdnUrl(): string | undefined {
    return this.getAttribute("cdn-url") ?? undefined;
  }
  set cdnUrl(val: string | undefined) {
    if (val) this.setAttribute("cdn-url", val);
    else this.removeAttribute("cdn-url");
  }

  get placeholder(): string {
    return (
      this.getAttribute("placeholder") ||
      "Start typing a NZ address (e.g. 14 Oriental Parade)"
    );
  }
  set placeholder(val: string) {
    this.setAttribute("placeholder", val);
  }

  get maxResults(): number {
    const raw = this.getAttribute("max-results");
    const parsed = raw ? Number.parseInt(raw, 10) : 8;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 8;
  }
  set maxResults(val: number) {
    this.setAttribute("max-results", String(val));
  }

  get speculativePrefetch(): boolean {
    const attr = this.getAttribute("speculative-prefetch");
    return attr === null ? true : attr !== "false";
  }
  set speculativePrefetch(val: boolean) {
    this.setAttribute("speculative-prefetch", String(val));
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }
  set disabled(val: boolean) {
    if (val) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }

  get value(): string {
    return this._value;
  }
  set value(val: string) {
    this._value = val;
    if (this.mounted && !this.activeCorridor) {
      this.inputEl.value = val;
      this.renderState();
    }
  }

  get client(): NZAddressSearch | null {
    return this._customClient;
  }
  set client(val: NZAddressSearch | null) {
    this._customClient = val;
    this._engine = val;
  }

  private get engine(): NZAddressSearch {
    if (this._customClient) return this._customClient;
    if (!this._engine) {
      this._engine = new NZAddressSearch({ cdnUrl: this.cdnUrl });
    }
    return this._engine;
  }

  connectedCallback() {
    if (this.mounted || !this.shadowRoot) return;
    this.mounted = true;

    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <div class="root">
        <div class="input-box">
          <span class="chip hidden">
            <span class="chip-label"></span>
            <button type="button" class="chip-clear" aria-label="Change street">&times;</button>
          </span>
          <input
            type="text"
            class="input"
            role="combobox"
            autocomplete="off"
            spellcheck="false"
            aria-autocomplete="list"
            aria-expanded="false"
            aria-controls="nz-addr-listbox"
          />
          <span class="spinner hidden" aria-label="Loading"></span>
          <button type="button" class="clear-btn hidden" aria-label="Clear address">&times;</button>
        </div>
        <div class="error hidden" role="alert"></div>
        <div id="nz-addr-listbox" class="dropdown hidden" role="listbox"></div>
      </div>
    `;

    this.rootEl = this.shadowRoot.querySelector(".root")!;
    this.inputBoxEl = this.shadowRoot.querySelector(".input-box")!;
    this.chipEl = this.shadowRoot.querySelector(".chip")!;
    this.chipLabelEl = this.shadowRoot.querySelector(".chip-label")!;
    this.inputEl = this.shadowRoot.querySelector(".input")!;
    this.spinnerEl = this.shadowRoot.querySelector(".spinner")!;
    this.clearBtnEl = this.shadowRoot.querySelector(".clear-btn")!;
    this.errorEl = this.shadowRoot.querySelector(".error")!;
    this.dropdownEl = this.shadowRoot.querySelector(".dropdown")!;

    const chipClearBtn = this.shadowRoot.querySelector(".chip-clear")!;
    chipClearBtn.addEventListener("click", () => this.clearActiveCorridor(true));

    this.clearBtnEl.addEventListener("click", () => {
      this._value = "";
      this.activeCorridor = null;
      this.activeLeaves = [];
      this.numberInput = "";
      this.corridors = [];
      this.inlineLeaves = null;
      this.parsedQuery = null;
      this.isOpen = false;
      this.inputEl.value = "";
      this.renderState();
      this.inputEl.focus();
    });

    this.inputEl.addEventListener("input", () => {
      if (this.activeCorridor) {
        this.numberInput = this.inputEl.value;
        this.highlightedIndex = 0;
        this.isOpen = true;
        this.renderState();
      } else {
        this._value = this.inputEl.value;
        void this.runSearch(this._value);
      }
    });

    this.inputEl.addEventListener("focus", () => {
      void this.ensureInit();
      if (
        this.activeCorridor ||
        this.corridors.length > 0 ||
        this.parsedQuery?.numberPart
      ) {
        this.isOpen = true;
        this.renderState();
      }
    });

    this.inputEl.addEventListener("keydown", (e) => this.handleKeydown(e));

    this.rootEl.addEventListener("focusout", (e) => {
      const related = (e as FocusEvent).relatedTarget as Node | null;
      if (!related || !this.shadowRoot?.contains(related)) {
        this.isOpen = false;
        this.renderState();
      }
    });

    if (this.hasAttribute("value")) {
      this._value = this.getAttribute("value") || "";
      this.inputEl.value = this._value;
    }

    this.renderState();
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null) {
    if (oldValue === newValue) return;
    if (name === "cdn-url" && !this._customClient) {
      this._engine = null;
    }
    if (name === "value" && newValue !== null) {
      this._value = newValue;
      if (this.mounted && !this.activeCorridor) {
        this.inputEl.value = newValue;
      }
    }
    if (this.mounted) {
      this.renderState();
    }
  }

  private emitTelemetry(detail: NZAddressTelemetryEventDetail) {
    this.dispatchEvent(
      new CustomEvent<NZAddressTelemetryEventDetail>("telemetry", {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private getFilteredLeaves(): {
    leaves: AddressLeaf[];
    isNearestFallback: boolean;
  } {
    if (!this.activeCorridor) {
      return { leaves: [], isNearestFallback: false };
    }
    const res = matchLeaves(
      this.activeLeaves,
      this.numberInput,
      this.maxResults,
    );
    return {
      leaves: res.matches,
      isNearestFallback:
        this.numberInput.trim().length > 0
          ? res.isNearestFallback
          : this.isNearestFallback,
    };
  }

  private getVisibleItemCount(): number {
    if (this.activeCorridor) return this.getFilteredLeaves().leaves.length;
    if (this.inlineLeaves) return this.inlineLeaves.leaves.length;
    return this.corridors.length;
  }

  private async ensureInit(): Promise<boolean> {
    if (this.engine.isReady) return true;
    this.isInitializing = true;
    this.errorMsg = null;
    this.renderState();
    const t0 = performance.now();
    try {
      await this.engine.init();
      this.emitTelemetry({
        stage: "init",
        durationMs: performance.now() - t0,
      });
      return true;
    } catch (err) {
      this.errorMsg =
        err instanceof Error ? err.message : "Failed to load NZ address index";
      return false;
    } finally {
      this.isInitializing = false;
      this.renderState();
    }
  }

  private async runSearch(raw: string) {
    const seq = ++this.searchSeq;
    this.inlineLeaves = null;
    this.errorMsg = null;

    if (!raw.trim()) {
      this.parsedQuery = null;
      this.corridors = [];
      this.isOpen = false;
      this.renderState();
      return;
    }

    const ok = await this.ensureInit();
    if (!ok || seq !== this.searchSeq) return;

    const result = await this.engine.search(raw, this.maxResults);
    if (seq !== this.searchSeq) return;

    this.parsedQuery = result.parsed;
    this.corridors = result.corridors;
    this.highlightedIndex = 0;
    this.isOpen = true;
    this.renderState();

    this.emitTelemetry({
      stage: "corridor-search",
      durationMs: result.durationMs,
      resultCount: result.corridors.length,
      query: raw,
    });

    if (
      this.speculativePrefetch &&
      result.parsed.numberPart &&
      result.corridors.length > 0 &&
      result.corridors.length <= 2
    ) {
      const primary = result.corridors[0];
      try {
        const stats = await this.engine.loadNumbersWithStats(primary);
        if (seq !== this.searchSeq) return;

        this.emitTelemetry({
          stage: "range-fetch",
          durationMs: stats.durationMs,
          byteLength: stats.byteLength,
          fromCache: stats.fromCache,
          resultCount: stats.leaves.length,
          query: formatCorridorStreet(primary),
        });

        if (result.corridors.length === 1 && result.parsed.numberPart) {
          const matched = matchLeaves(
            stats.leaves,
            result.parsed.numberPart,
            this.maxResults,
          );
          if (matched.matches.length > 0) {
            this.inlineLeaves = {
              corridor: primary,
              leaves: matched.matches,
              isNearestFallback: matched.isNearestFallback,
            };
            this.highlightedIndex = 0;
            this.renderState();
          }
        }
      } catch {
        // Non-fatal: clicking the corridor will retry and surface any error
      }
    }
  }

  private async handleCorridorSelect(corridor: CorridorResult) {
    const seq = ++this.searchSeq;
    this.isLoadingNumbers = true;
    this.errorMsg = null;
    this.renderState();

    try {
      const stats = await this.engine.loadNumbersWithStats(corridor);
      if (seq !== this.searchSeq) return;

      this.emitTelemetry({
        stage: "range-fetch",
        durationMs: stats.durationMs,
        byteLength: stats.byteLength,
        fromCache: stats.fromCache,
        resultCount: stats.leaves.length,
        query: formatCorridorStreet(corridor),
      });

      const numPart = this.parsedQuery?.numberPart;
      if (numPart) {
        const matched = matchLeaves(stats.leaves, numPart, this.maxResults);
        if (matched.exact) {
          this.commitSelection(corridor, matched.exact);
          return;
        }
        this.activeCorridor = corridor;
        this.activeLeaves = stats.leaves;
        this.numberInput = numPart.raw;
        this.isNearestFallback = matched.isNearestFallback;
        this.inlineLeaves = null;
        this.highlightedIndex = 0;
        this.isOpen = true;
        this.inputEl.value = this.numberInput;
        this.renderState();
        this.inputEl.focus();
        return;
      }

      this.activeCorridor = corridor;
      this.activeLeaves = stats.leaves;
      this.numberInput = "";
      this.isNearestFallback = false;
      this.inlineLeaves = null;
      this.highlightedIndex = 0;
      this.isOpen = true;
      this.inputEl.value = "";
      this.renderState();
      this.inputEl.focus();
    } catch (err) {
      this.errorMsg =
        err instanceof Error ? err.message : "Failed to load street numbers";
      this.renderState();
    } finally {
      if (seq === this.searchSeq) {
        this.isLoadingNumbers = false;
        this.renderState();
      }
    }
  }

  private commitSelection(corridor: CorridorResult, leaf: AddressLeaf) {
    const resolved = resolveAddress(corridor, leaf);
    this._value = resolved.fullAddress;
    this.activeCorridor = null;
    this.activeLeaves = [];
    this.numberInput = "";
    this.inlineLeaves = null;
    this.corridors = [];
    this.parsedQuery = null;
    this.isOpen = false;
    this.inputEl.value = resolved.fullAddress;
    this.renderState();

    this.dispatchEvent(
      new CustomEvent<ResolvedAddress>("select", {
        detail: resolved,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private clearActiveCorridor(restoreStreet = true) {
    const prev = this.activeCorridor;
    this.activeCorridor = null;
    this.activeLeaves = [];
    this.numberInput = "";
    this.isNearestFallback = false;
    if (restoreStreet && prev) {
      this._value = formatCorridorStreet(prev);
      this.inputEl.value = this._value;
      void this.runSearch(this._value);
    } else {
      this.inputEl.value = this._value;
      this.renderState();
    }
    this.inputEl.focus();
  }

  private handleKeydown(e: KeyboardEvent) {
    if (e.key === "Backspace" && this.activeCorridor && !this.numberInput) {
      e.preventDefault();
      this.clearActiveCorridor(true);
      return;
    }

    if (e.key === "Escape") {
      if (this.isOpen) {
        e.preventDefault();
        this.isOpen = false;
        this.renderState();
      } else if (this.activeCorridor) {
        e.preventDefault();
        this.clearActiveCorridor(true);
      }
      return;
    }

    const count = this.getVisibleItemCount();
    if (!this.isOpen || count === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      this.highlightedIndex = (this.highlightedIndex + 1) % count;
      this.renderDropdown();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.highlightedIndex = (this.highlightedIndex - 1 + count) % count;
      this.renderDropdown();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (this.activeCorridor) {
        const leaf = this.getFilteredLeaves().leaves[this.highlightedIndex];
        if (leaf) this.commitSelection(this.activeCorridor, leaf);
      } else if (this.inlineLeaves) {
        const leaf = this.inlineLeaves.leaves[this.highlightedIndex];
        if (leaf) this.commitSelection(this.inlineLeaves.corridor, leaf);
      } else {
        const corridor = this.corridors[this.highlightedIndex];
        if (corridor) void this.handleCorridorSelect(corridor);
      }
    }
  }

  private renderState() {
    if (!this.mounted) return;

    this.inputBoxEl.classList.toggle("is-focused", this.isOpen);
    this.inputBoxEl.classList.toggle("is-disabled", this.disabled);
    this.inputEl.disabled = this.disabled;
    this.inputEl.setAttribute("aria-expanded", String(this.isOpen));

    if (this.activeCorridor) {
      const street = formatCorridorStreet(this.activeCorridor);
      this.chipEl.classList.remove("hidden");
      this.chipLabelEl.textContent = street;
      this.inputEl.placeholder = `House / unit no. (e.g. 14B) on ${street}`;
    } else {
      this.chipEl.classList.add("hidden");
      this.inputEl.placeholder = this.placeholder;
    }

    const busy = this.isInitializing || this.isLoadingNumbers;
    this.spinnerEl.classList.toggle("hidden", !busy);
    const hasValue = Boolean(this._value || this.activeCorridor);
    this.clearBtnEl.classList.toggle("hidden", busy || !hasValue);

    if (this.errorMsg) {
      this.errorEl.textContent = this.errorMsg;
      this.errorEl.classList.remove("hidden");
    } else {
      this.errorEl.classList.add("hidden");
    }

    this.renderDropdown();
  }

  private renderDropdown() {
    if (!this.isOpen || this.errorMsg) {
      this.dropdownEl.classList.add("hidden");
      return;
    }

    this.dropdownEl.innerHTML = "";

    if (this.isInitializing) {
      this.dropdownEl.innerHTML = `<div class="hint">Loading NZ street index (~2 MB)...</div>`;
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this.activeCorridor) {
      const corridor = this.activeCorridor;
      const { leaves, isNearestFallback } = this.getFilteredLeaves();
      const street = formatCorridorStreet(corridor);
      const locality = formatCorridorLocality(corridor);

      const header = document.createElement("div");
      header.className = "header";
      header.textContent = isNearestFallback
        ? `No exact match — nearest numbers on ${street}`
        : `Select number on ${street}, ${locality}`;
      this.dropdownEl.appendChild(header);

      leaves.forEach((leaf, i) => {
        const btn = this.createOptionButton(
          i,
          `<strong>${escapeHtml(leaf.label)}</strong> ${escapeHtml(street)}`,
          escapeHtml(locality),
          () => this.commitSelection(corridor, leaf),
        );
        this.dropdownEl.appendChild(btn);
      });

      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this.inlineLeaves) {
      const { corridor, leaves, isNearestFallback } = this.inlineLeaves;
      const street = formatCorridorStreet(corridor);
      const locality = formatCorridorLocality(corridor);

      const header = document.createElement("div");
      header.className = "header";
      header.textContent = isNearestFallback
        ? `Nearest numbers on ${street}`
        : `${street}, ${locality}`;
      this.dropdownEl.appendChild(header);

      leaves.forEach((leaf, i) => {
        const btn = this.createOptionButton(
          i,
          `<strong>${escapeHtml(leaf.label)}</strong> ${escapeHtml(street)}`,
          escapeHtml(locality),
          () => this.commitSelection(corridor, leaf),
        );
        this.dropdownEl.appendChild(btn);
      });

      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (
      this.parsedQuery?.numberPart &&
      this.parsedQuery.roadQuery.length < 2
    ) {
      this.dropdownEl.innerHTML = `<div class="hint">Keep typing street name (e.g. <strong>${escapeHtml(this.parsedQuery.numberPart.raw)} Oriental Parade</strong>)...</div>`;
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this.corridors.length > 0) {
      const numRaw = this.parsedQuery?.numberPart?.raw;
      this.corridors.forEach((corridor, i) => {
        const street = formatCorridorStreet(corridor);
        const locality = formatCorridorLocality(corridor);
        const primaryHtml = numRaw
          ? `<strong>${escapeHtml(numRaw)}</strong> ${escapeHtml(street)}`
          : escapeHtml(street);
        const secondaryHtml = numRaw
          ? escapeHtml(locality)
          : `${escapeHtml(locality)} <span class="count">&middot; ${corridor.leafCount} addresses</span>`;

        const btn = this.createOptionButton(i, primaryHtml, secondaryHtml, () =>
          void this.handleCorridorSelect(corridor),
        );
        this.dropdownEl.appendChild(btn);
      });
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this._value.trim().length >= 2) {
      this.dropdownEl.innerHTML = `<div class="hint">No matching NZ streets found.</div>`;
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    this.dropdownEl.classList.add("hidden");
  }

  private createOptionButton(
    index: number,
    primaryHtml: string,
    secondaryHtml: string,
    onPick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(this.highlightedIndex === index));
    btn.className =
      this.highlightedIndex === index ? "option is-highlighted" : "option";
    btn.innerHTML = `<span class="primary">${primaryHtml}</span><span class="secondary">${secondaryHtml}</span>`;

    btn.addEventListener("mouseenter", () => {
      if (this.highlightedIndex !== index) {
        this.highlightedIndex = index;
        this.updateHighlightClasses();
      }
    });
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      onPick();
    });

    return btn;
  }

  private updateHighlightClasses() {
    const buttons = this.dropdownEl.querySelectorAll("button.option");
    buttons.forEach((b, idx) => {
      const active = idx === this.highlightedIndex;
      b.classList.toggle("is-highlighted", active);
      b.setAttribute("aria-selected", String(active));
    });
  }
}

export function registerNZAddressElement(tagName = "nz-address-search") {
  if (
    typeof customElements !== "undefined" &&
    !customElements.get(tagName)
  ) {
    customElements.define(tagName, NZAddressSearchElement);
  }
}

// Auto-register default tag name in browser environments
registerNZAddressElement();
