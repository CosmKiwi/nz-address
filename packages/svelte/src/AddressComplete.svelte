<script lang="ts">
  import { tick } from "svelte";
  import {
    NZAddressSearch,
    formatCorridorLocality,
    formatCorridorStreet,
    matchLeaves,
    resolveAddress,
    type AddressLeaf,
    type CorridorResult,
    type ParsedAddressQuery,
  } from "@cosmkiwi/nz-address";
  import type { AddressCompleteProps } from "./types.js";

  let {
    cdnUrl,
    client,
    value = $bindable(""),
    placeholder = "Start typing a NZ address (e.g. 14 Oriental Parade)",
    maxResults = 8,
    speculativePrefetch = true,
    disabled = false,
    id,
    name,
    onSelect,
    onTelemetry,
  }: AddressCompleteProps = $props();

  const listboxId = $derived(id ? `${id}-listbox` : "nz-address-listbox");

  // Search engine instance (uses provided client or lazily creates one for cdnUrl)
  const engine = $derived(client ?? new NZAddressSearch({ cdnUrl }));

  // Component state
  let inputEl = $state<HTMLInputElement | null>(null);
  let isOpen = $state(false);
  let isInitializing = $state(false);
  let isLoadingNumbers = $state(false);
  let errorMsg = $state<string | null>(null);

  // Stage 1 state
  let parsedQuery = $state<ParsedAddressQuery | null>(null);
  let corridors = $state<CorridorResult[]>([]);

  // Stage 2 state (either when picking a number on a chosen corridor, or when 1 corridor matched with speculative prefetch)
  let activeCorridor = $state<CorridorResult | null>(null);
  let activeLeaves = $state<AddressLeaf[]>([]);
  let numberInput = $state("");
  let isNearestFallback = $state(false);

  // Speculative inline leaves when exactly 1 corridor matches a numbered query
  let inlineLeaves = $state<{
    corridor: CorridorResult;
    leaves: AddressLeaf[];
    isNearestFallback: boolean;
  } | null>(null);

  let highlightedIndex = $state(0);
  let searchSeq = 0;

  // Derived filtered leaves when in pick-number mode
  const filteredLeaves = $derived.by(() => {
    if (!activeCorridor) return [];
    const res = matchLeaves(activeLeaves, numberInput, maxResults);
    return res.matches;
  });

  const activeNearestFallback = $derived.by(() => {
    if (!activeCorridor) return false;
    if (!numberInput.trim()) return false;
    return matchLeaves(activeLeaves, numberInput, maxResults).isNearestFallback;
  });

  // Total selectable items currently visible in the dropdown
  const visibleItemCount = $derived.by(() => {
    if (activeCorridor) return filteredLeaves.length;
    if (inlineLeaves) return inlineLeaves.leaves.length;
    return corridors.length;
  });

  async function ensureInit(): Promise<boolean> {
    if (engine.isReady) return true;
    isInitializing = true;
    errorMsg = null;
    const t0 = performance.now();
    try {
      await engine.init();
      onTelemetry?.({
        stage: "init",
        durationMs: performance.now() - t0,
      });
      return true;
    } catch (err) {
      errorMsg =
        err instanceof Error ? err.message : "Failed to load NZ address index";
      return false;
    } finally {
      isInitializing = false;
    }
  }

  async function runSearch(raw: string) {
    const seq = ++searchSeq;
    inlineLeaves = null;
    errorMsg = null;

    if (!raw.trim()) {
      parsedQuery = null;
      corridors = [];
      isOpen = false;
      return;
    }

    const ok = await ensureInit();
    if (!ok || seq !== searchSeq) return;

    const result = await engine.search(raw, maxResults);
    if (seq !== searchSeq) return;

    parsedQuery = result.parsed;
    corridors = result.corridors;
    highlightedIndex = 0;
    isOpen = true;

    onTelemetry?.({
      stage: "corridor-search",
      durationMs: result.durationMs,
      resultCount: result.corridors.length,
      query: raw,
    });

    // Speculative Stage 2 Range prefetch when user typed a number and narrowed to <= 2 corridors
    if (
      speculativePrefetch &&
      result.parsed.numberPart &&
      result.corridors.length > 0 &&
      result.corridors.length <= 2
    ) {
      const primary = result.corridors[0];
      try {
        const stats = await engine.loadNumbersWithStats(primary);
        if (seq !== searchSeq) return;

        onTelemetry?.({
          stage: "range-fetch",
          durationMs: stats.durationMs,
          byteLength: stats.byteLength,
          fromCache: stats.fromCache,
          resultCount: stats.leaves.length,
          query: formatCorridorStreet(primary),
        });

        // If only 1 corridor matched, surface the exact/candidate numbers right in the dropdown!
        if (result.corridors.length === 1 && result.parsed.numberPart) {
          const matched = matchLeaves(
            stats.leaves,
            result.parsed.numberPart,
            maxResults,
          );
          if (matched.matches.length > 0) {
            inlineLeaves = {
              corridor: primary,
              leaves: matched.matches,
              isNearestFallback: matched.isNearestFallback,
            };
            highlightedIndex = 0;
          }
        }
      } catch {
        // Non-fatal: clicking the corridor will retry and surface any error
      }
    }
  }

  async function handleCorridorSelect(corridor: CorridorResult) {
    const seq = ++searchSeq;
    isLoadingNumbers = true;
    errorMsg = null;

    try {
      const stats = await engine.loadNumbersWithStats(corridor);
      if (seq !== searchSeq) return;

      onTelemetry?.({
        stage: "range-fetch",
        durationMs: stats.durationMs,
        byteLength: stats.byteLength,
        fromCache: stats.fromCache,
        resultCount: stats.leaves.length,
        query: formatCorridorStreet(corridor),
      });

      const numPart = parsedQuery?.numberPart;
      if (numPart) {
        const matched = matchLeaves(stats.leaves, numPart, maxResults);
        // Exact match exists -> resolve immediately in a single click!
        if (matched.exact) {
          commitSelection(corridor, matched.exact);
          return;
        }
        // No exact match (e.g. only 1/34 & 2/34 exist for "34", or nearest fallback) -> let user pick
        activeCorridor = corridor;
        activeLeaves = stats.leaves;
        numberInput = numPart.raw;
        isNearestFallback = matched.isNearestFallback;
        inlineLeaves = null;
        highlightedIndex = 0;
        isOpen = true;
        await tick();
        inputEl?.focus();
        return;
      }

      // Street-first flow: enter pick-number mode for this corridor
      activeCorridor = corridor;
      activeLeaves = stats.leaves;
      numberInput = "";
      isNearestFallback = false;
      inlineLeaves = null;
      highlightedIndex = 0;
      isOpen = true;
      await tick();
      inputEl?.focus();
    } catch (err) {
      errorMsg =
        err instanceof Error ? err.message : "Failed to load street numbers";
    } finally {
      if (seq === searchSeq) isLoadingNumbers = false;
    }
  }

  function commitSelection(corridor: CorridorResult, leaf: AddressLeaf) {
    const resolved = resolveAddress(corridor, leaf);
    value = resolved.fullAddress;
    activeCorridor = null;
    activeLeaves = [];
    numberInput = "";
    inlineLeaves = null;
    corridors = [];
    parsedQuery = null;
    isOpen = false;
    onSelect?.(resolved);
  }

  function clearActiveCorridor(restoreStreet = true) {
    const prev = activeCorridor;
    activeCorridor = null;
    activeLeaves = [];
    numberInput = "";
    isNearestFallback = false;
    if (restoreStreet && prev) {
      value = formatCorridorStreet(prev);
      runSearch(value);
    }
    inputEl?.focus();
  }

  function handleInput(e: Event) {
    const target = e.currentTarget as HTMLInputElement;
    if (activeCorridor) {
      numberInput = target.value;
      highlightedIndex = 0;
      isOpen = true;
    } else {
      value = target.value;
      runSearch(value);
    }
  }

  function handleFocus() {
    ensureInit();
    if (activeCorridor || corridors.length > 0 || parsedQuery?.numberPart) {
      isOpen = true;
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Backspace" && activeCorridor && !numberInput) {
      e.preventDefault();
      clearActiveCorridor(true);
      return;
    }

    if (e.key === "Escape") {
      if (isOpen) {
        e.preventDefault();
        isOpen = false;
      } else if (activeCorridor) {
        e.preventDefault();
        clearActiveCorridor(true);
      }
      return;
    }

    if (!isOpen || visibleItemCount === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      highlightedIndex = (highlightedIndex + 1) % visibleItemCount;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      highlightedIndex =
        (highlightedIndex - 1 + visibleItemCount) % visibleItemCount;
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeCorridor) {
        const leaf = filteredLeaves[highlightedIndex];
        if (leaf) commitSelection(activeCorridor, leaf);
      } else if (inlineLeaves) {
        const leaf = inlineLeaves.leaves[highlightedIndex];
        if (leaf) commitSelection(inlineLeaves.corridor, leaf);
      } else {
        const corridor = corridors[highlightedIndex];
        if (corridor) handleCorridorSelect(corridor);
      }
    }
  }

  function handleBlur(e: FocusEvent) {
    const related = e.relatedTarget as HTMLElement | null;
    const current = e.currentTarget as HTMLElement;
    if (!related || !current.contains(related)) {
      isOpen = false;
    }
  }
</script>

<div class="nz-addr-root" onfocusout={handleBlur}>
  <div class="nz-addr-input-box" class:is-focused={isOpen} class:is-disabled={disabled}>
    {#if activeCorridor}
      <span class="nz-addr-chip">
        <span>{formatCorridorStreet(activeCorridor)}</span>
        <button
          type="button"
          class="nz-addr-chip-clear"
          aria-label="Change street"
          onclick={() => clearActiveCorridor(true)}
        >
          &times;
        </button>
      </span>
    {/if}

    <input
      bind:this={inputEl}
      {id}
      {name}
      type="text"
      class="nz-addr-input"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      aria-autocomplete="list"
      aria-expanded={isOpen}
      aria-controls={listboxId}
      {disabled}
      value={activeCorridor ? numberInput : value}
      placeholder={activeCorridor
        ? `House / unit no. (e.g. 14B) on ${formatCorridorStreet(activeCorridor)}`
        : placeholder}
      oninput={handleInput}
      onfocus={handleFocus}
      onkeydown={handleKeydown}
    />

    {#if isInitializing || isLoadingNumbers}
      <span class="nz-addr-spinner" aria-label="Loading"></span>
    {:else if value || activeCorridor}
      <button
        type="button"
        class="nz-addr-clear"
        aria-label="Clear address"
        onclick={() => {
          value = "";
          activeCorridor = null;
          activeLeaves = [];
          numberInput = "";
          corridors = [];
          inlineLeaves = null;
          parsedQuery = null;
          isOpen = false;
          inputEl?.focus();
        }}
      >
        &times;
      </button>
    {/if}
  </div>

  {#if errorMsg}
    <div class="nz-addr-error" role="alert">{errorMsg}</div>
  {/if}

  {#if isOpen && !errorMsg}
    <div id={listboxId} class="nz-addr-dropdown" role="listbox">
      {#if isInitializing}
        <div class="nz-addr-hint">Loading NZ street index (~2 MB)...</div>

      {:else if activeCorridor}
        <!-- Pick-number mode for a selected corridor -->
        <div class="nz-addr-header">
          {#if activeNearestFallback || isNearestFallback}
            No exact match — nearest numbers on {formatCorridorStreet(activeCorridor)}
          {:else}
            Select number on {formatCorridorStreet(activeCorridor)}, {formatCorridorLocality(activeCorridor)}
          {/if}
        </div>
        {#each filteredLeaves as leaf, i (leaf.label + ":" + i)}
          <button
            type="button"
            role="option"
            aria-selected={highlightedIndex === i}
            class="nz-addr-option"
            class:is-highlighted={highlightedIndex === i}
            onmouseenter={() => (highlightedIndex = i)}
            onmousedown={(e) => {
              e.preventDefault();
              if (activeCorridor) commitSelection(activeCorridor, leaf);
            }}
          >
            <span class="nz-addr-primary">
              <strong>{leaf.label}</strong> {formatCorridorStreet(activeCorridor)}
            </span>
            <span class="nz-addr-secondary">
              {formatCorridorLocality(activeCorridor)}
            </span>
          </button>
        {/each}

      {:else if inlineLeaves}
        <!-- Single-corridor fast path with speculatively prefetched exact/unit matches -->
        <div class="nz-addr-header">
          {#if inlineLeaves.isNearestFallback}
            Nearest numbers on {formatCorridorStreet(inlineLeaves.corridor)}
          {:else}
            {formatCorridorStreet(inlineLeaves.corridor)}, {formatCorridorLocality(inlineLeaves.corridor)}
          {/if}
        </div>
        {#each inlineLeaves.leaves as leaf, i (leaf.label + ":" + i)}
          <button
            type="button"
            role="option"
            aria-selected={highlightedIndex === i}
            class="nz-addr-option"
            class:is-highlighted={highlightedIndex === i}
            onmouseenter={() => (highlightedIndex = i)}
            onmousedown={(e) => {
              e.preventDefault();
              if (inlineLeaves) commitSelection(inlineLeaves.corridor, leaf);
            }}
          >
            <span class="nz-addr-primary">
              <strong>{leaf.label}</strong> {formatCorridorStreet(inlineLeaves.corridor)}
            </span>
            <span class="nz-addr-secondary">
              {formatCorridorLocality(inlineLeaves.corridor)}
            </span>
          </button>
        {/each}

      {:else if parsedQuery?.numberPart && parsedQuery.roadQuery.length < 2}
        <div class="nz-addr-hint">
          Keep typing street name (e.g. <strong>{parsedQuery.numberPart.raw} Oriental Parade</strong>)...
        </div>

      {:else if corridors.length > 0}
        {#each corridors as corridor, i (corridor.id)}
          <button
            type="button"
            role="option"
            aria-selected={highlightedIndex === i}
            class="nz-addr-option"
            class:is-highlighted={highlightedIndex === i}
            onmouseenter={() => (highlightedIndex = i)}
            onmousedown={(e) => {
              e.preventDefault();
              handleCorridorSelect(corridor);
            }}
          >
            <span class="nz-addr-primary">
              {#if parsedQuery?.numberPart}
                <strong>{parsedQuery.numberPart.raw}</strong>
              {/if}
              {formatCorridorStreet(corridor)}
            </span>
            <span class="nz-addr-secondary">
              {formatCorridorLocality(corridor)}
              {#if !parsedQuery?.numberPart}
                <span class="nz-addr-count">· {corridor.leafCount} addresses</span>
              {/if}
            </span>
          </button>
        {/each}

      {:else if value.trim().length >= 2}
        <div class="nz-addr-hint">No matching NZ streets found.</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .nz-addr-root {
    position: relative;
    width: 100%;
    font-family: var(--nz-addr-font, system-ui, -apple-system, sans-serif);
  }

  .nz-addr-input-box {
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

  .nz-addr-input-box.is-focused,
  .nz-addr-input-box:focus-within {
    border-color: var(--nz-addr-accent, #2563eb);
    box-shadow: 0 0 0 3px var(--nz-addr-focus-ring, rgba(37, 99, 235, 0.15));
  }

  .nz-addr-input-box.is-disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .nz-addr-chip {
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

  .nz-addr-chip-clear,
  .nz-addr-clear {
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

  .nz-addr-chip-clear:hover,
  .nz-addr-clear:hover {
    opacity: 1;
  }

  .nz-addr-input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--nz-addr-fg, #0f172a);
    font-size: var(--nz-addr-font-size, 0.95rem);
    line-height: 1.4;
  }

  .nz-addr-spinner {
    width: 1rem;
    height: 1rem;
    border: 2px solid var(--nz-addr-border, #cbd5e1);
    border-top-color: var(--nz-addr-accent, #2563eb);
    border-radius: 50%;
    animation: nz-addr-spin 0.6s linear infinite;
    flex-shrink: 0;
  }

  @keyframes nz-addr-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .nz-addr-dropdown {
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

  .nz-addr-header {
    padding: 0.4rem 0.65rem 0.25rem;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--nz-addr-muted, #64748b);
  }

  .nz-addr-option {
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
  }

  .nz-addr-option.is-highlighted {
    background: var(--nz-addr-hover-bg, #f1f5f9);
  }

  .nz-addr-primary {
    font-size: 0.92rem;
    line-height: 1.3;
  }

  .nz-addr-secondary {
    font-size: 0.8rem;
    color: var(--nz-addr-muted, #64748b);
  }

  .nz-addr-count {
    opacity: 0.8;
  }

  .nz-addr-hint {
    padding: 0.65rem 0.75rem;
    font-size: 0.85rem;
    color: var(--nz-addr-muted, #64748b);
  }

  .nz-addr-error {
    margin-top: 0.35rem;
    font-size: 0.82rem;
    color: #dc2626;
  }
</style>
