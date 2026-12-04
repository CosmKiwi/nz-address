<script lang="ts">
	import {
		AddressComplete,
		type AddressTelemetry,
		type ResolvedAddress
	} from '@cosmkiwi/nz-address-svelte';

	let addressText = $state('');
	let selected = $state<ResolvedAddress | null>(null);
	let speculativePrefetch = $state(true);
	let telemetry = $state<AddressTelemetry[]>([]);

	function handleSelect(address: ResolvedAddress) {
		selected = address;
	}

	function handleTelemetry(event: AddressTelemetry) {
		telemetry = [event, ...telemetry].slice(0, 12);
	}
</script>

<main class="page">
	<header class="hero">
		<h1>@cosmkiwi/nz-address</h1>
		<p>
			Zero-API-key New Zealand address autocomplete (2.43M LINZ addresses). Type naturally — e.g.
			<code>450 Queen St Auckland</code>, <code>140 Oriental Pde</code>, <code>Māngere</code>, or
			just a street name.
		</p>
	</header>

	<section class="card">
		<div class="field-header">
			<label for="nz-addr-demo">NZ Address</label>
			<label class="toggle">
				<input type="checkbox" bind:checked={speculativePrefetch} />
				<span>Speculative Range prefetch</span>
			</label>
		</div>

		<AddressComplete
			id="nz-addr-demo"
			cdnUrl="/index-data"
			bind:value={addressText}
			{speculativePrefetch}
			onSelect={handleSelect}
			onTelemetry={handleTelemetry}
		/>
	</section>

	{#if selected}
		<section class="card result">
			<h2>Selected Address</h2>
			<p class="full-address">{selected.fullAddress}</p>
			<dl class="meta-grid">
				<div>
					<dt>Street</dt>
					<dd>{selected.streetAddress}</dd>
				</div>
				<div>
					<dt>Suburb</dt>
					<dd>{selected.suburb || '—'}</dd>
				</div>
				<div>
					<dt>City / TA</dt>
					<dd>{selected.cityOrTa || '—'}</dd>
				</div>
				<div>
					<dt>Coordinates</dt>
					<dd><code>{selected.lat}, {selected.lon}</code></dd>
				</div>
			</dl>
		</section>
	{/if}

	<section class="card">
		<h2>Live Telemetry</h2>
		{#if telemetry.length === 0}
			<p class="empty">Focus or type in the input above to inspect Stage 1 latency and Stage 2 HTTP 206 Range bytes.</p>
		{:else}
			<ul class="log">
				{#each telemetry as item, idx (idx)}
					<li>
						<span class="badge stage-{item.stage}">{item.stage}</span>
						<span class="metric">{item.durationMs.toFixed(2)} ms</span>
						{#if item.byteLength !== undefined}
							<span class="metric">
								{item.fromCache ? 'cache hit (0 B)' : `${item.byteLength.toLocaleString()} B`}
							</span>
						{/if}
						{#if item.query}
							<span class="query">"{item.query}"</span>
						{/if}
						{#if item.resultCount !== undefined}
							<span class="count">→ {item.resultCount}</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</main>

<style>
	:global(body) {
		margin: 0;
		background: #f8fafc;
		color: #0f172a;
		font-family: system-ui, -apple-system, sans-serif;
	}

	.page {
		max-width: 680px;
		margin: 3rem auto;
		padding: 0 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}

	.hero h1 {
		margin: 0 0 0.4rem;
		font-size: 1.6rem;
		letter-spacing: -0.02em;
	}

	.hero p {
		margin: 0;
		color: #475569;
		line-height: 1.5;
	}

	.card {
		background: #ffffff;
		border: 1px solid #e2e8f0;
		border-radius: 12px;
		padding: 1.25rem;
		box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
	}

	.card h2 {
		margin: 0 0 0.75rem;
		font-size: 0.95rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #64748b;
	}

	.field-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 0.5rem;
		font-size: 0.9rem;
		font-weight: 600;
	}

	.toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 400;
		font-size: 0.82rem;
		color: #475569;
		cursor: pointer;
	}

	.full-address {
		margin: 0 0 1rem;
		font-size: 1.15rem;
		font-weight: 600;
	}

	.meta-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
		gap: 0.75rem;
		margin: 0;
	}

	.meta-grid dt {
		font-size: 0.75rem;
		color: #64748b;
		text-transform: uppercase;
	}

	.meta-grid dd {
		margin: 0.15rem 0 0;
		font-size: 0.9rem;
	}

	.empty {
		margin: 0;
		font-size: 0.88rem;
		color: #64748b;
	}

	.log {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		font-size: 0.84rem;
	}

	.log li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.35rem 0.5rem;
		background: #f8fafc;
		border-radius: 6px;
	}

	.badge {
		padding: 0.1rem 0.45rem;
		border-radius: 999px;
		font-size: 0.72rem;
		font-weight: 600;
	}

	.stage-init {
		background: #fef3c7;
		color: #92400e;
	}

	.stage-corridor-search {
		background: #dbeafe;
		color: #1e40af;
	}

	.stage-range-fetch {
		background: #dcfce7;
		color: #166534;
	}

	.metric {
		font-family: ui-monospace, SFMono-Regular, monospace;
		font-weight: 600;
	}

	.query {
		color: #334155;
	}

	.count {
		color: #64748b;
		margin-left: auto;
	}
</style>
