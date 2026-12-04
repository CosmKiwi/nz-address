import {
  BinaryIndexReader,
  haversineMeters,
  matchLeaves,
  parseAddressQuery,
  resolveAddress,
  type AddressLeaf,
  type CorridorResult,
  type ParsedAddressQuery,
  type ResolvedAddress,
  type ReverseGeocodeMatch,
} from "@cosmkiwi/nz-address";
import type { R2Bucket } from "./env.js";

interface IsolateIndexState {
  prefix: string;
  reader: BinaryIndexReader;
  manifest: Record<string, unknown>;
}

// Persists across warm Cloudflare Worker requests in the same isolate (~1.9 MB)
let isolateCache: IsolateIndexState | null = null;
let initPromise: Promise<IsolateIndexState> | null = null;

export interface EdgeSearchResponse {
  query: string;
  parsed: ParsedAddressQuery;
  corridors: CorridorResult[];
  addresses: ResolvedAddress[];
  isNearestFallback: boolean;
  telemetry: {
    coldStart: boolean;
    initMs: number;
    stage1Ms: number;
    stage2Ms: number;
    r2RangeBytes: number;
    corridorsScanned: number;
  };
}

export async function getIsolateIndex(
  bucket: R2Bucket,
  prefix: string,
): Promise<{ state: IsolateIndexState; coldStart: boolean; initMs: number }> {
  if (isolateCache && isolateCache.prefix === prefix) {
    return { state: isolateCache, coldStart: false, initMs: 0 };
  }

  const t0 = performance.now();
  if (!initPromise) {
    initPromise = (async () => {
      const key = (name: string) => (prefix ? `${prefix}/${name}` : name);
      const [roadObj, corrObj, subObj, strObj, manObj] = await Promise.all([
        bucket.get(key("road_names.bin")),
        bucket.get(key("corridors.bin")),
        bucket.get(key("suburbs.bin")),
        bucket.get(key("strings.bin")),
        bucket.get(key("manifest.json")),
      ]);

      if (!roadObj || !corrObj || !subObj || !strObj || !manObj) {
        throw new Error(
          `Missing NZ address index artifacts in R2 under prefix "${prefix}"`,
        );
      }

      const [roadNames, corridors, suburbs, strings, manifest] =
        await Promise.all([
          roadObj.arrayBuffer(),
          corrObj.arrayBuffer(),
          subObj.arrayBuffer(),
          strObj.arrayBuffer(),
          manObj.json<Record<string, unknown>>(),
        ]);

      const state: IsolateIndexState = {
        prefix,
        reader: new BinaryIndexReader(
          roadNames,
          corridors,
          suburbs,
          strings,
          manifest,
        ),
        manifest,
      };
      isolateCache = state;
      return state;
    })().finally(() => {
      initPromise = null;
    });
  }

  const state = await initPromise;
  return { state, coldStart: true, initMs: performance.now() - t0 };
}

export async function readCorridorLeavesFromR2(
  bucket: R2Bucket,
  prefix: string,
  corridor: CorridorResult,
): Promise<{ leaves: AddressLeaf[]; byteLength: number; durationMs: number }> {
  const t0 = performance.now();
  const byteLength = corridor.leafCount * 8;
  if (byteLength === 0) {
    return { leaves: [], byteLength: 0, durationMs: 0 };
  }

  const key = prefix ? `${prefix}/numbers.bin` : "numbers.bin";
  const obj = await bucket.get(key, {
    range: { offset: corridor.leafOffset, length: byteLength },
  });

  if (!obj) {
    throw new Error(`Missing numbers.bin in R2 at "${key}"`);
  }

  const buf = await obj.arrayBuffer();
  const leaves = BinaryIndexReader.unpackLeaves(buf, corridor);
  return {
    leaves,
    byteLength: buf.byteLength,
    durationMs: performance.now() - t0,
  };
}

export async function edgeSearch(
  bucket: R2Bucket,
  prefix: string,
  query: string,
  limit = 8,
): Promise<EdgeSearchResponse> {
  const { state, coldStart, initMs } = await getIsolateIndex(bucket, prefix);

  const t1 = performance.now();
  const parsed = parseAddressQuery(query);
  const corridors =
    parsed.roadQuery.length >= 2
      ? state.reader.searchRoads(parsed.roadQuery, {
          maxResults: limit,
          minMaxNum: parsed.numberPart?.num,
        })
      : [];
  const stage1Ms = performance.now() - t1;

  let stage2Ms = 0;
  let r2RangeBytes = 0;
  let isNearestFallback = false;
  const addresses: ResolvedAddress[] = [];

  // When a street number is present, resolve matching leaves via native R2 range reads
  // for up to the top 3 matching corridors.
  if (parsed.numberPart && corridors.length > 0) {
    const toProbe = corridors.slice(0, Math.min(3, corridors.length));
    const t2 = performance.now();
    const slices = await Promise.all(
      toProbe.map(async (corridor) => ({
        corridor,
        slice: await readCorridorLeavesFromR2(bucket, prefix, corridor),
      })),
    );
    stage2Ms = performance.now() - t2;

    for (const { corridor, slice } of slices) {
      r2RangeBytes += slice.byteLength;
      const matched = matchLeaves(slice.leaves, parsed.numberPart, limit);
      if (matched.exact) {
        addresses.push(resolveAddress(corridor, matched.exact));
      } else if (!matched.isNearestFallback) {
        for (const leaf of matched.matches.slice(0, 3)) {
          addresses.push(resolveAddress(corridor, leaf));
        }
      }
    }

    // If no exact or prefix matches were found across probed corridors, return nearest from top corridor
    if (addresses.length === 0 && slices.length > 0) {
      const top = slices[0];
      const nearest = matchLeaves(top.slice.leaves, parsed.numberPart, 5);
      isNearestFallback = nearest.isNearestFallback;
      for (const leaf of nearest.matches) {
        addresses.push(resolveAddress(top.corridor, leaf));
      }
    }
  }

  return {
    query,
    parsed,
    corridors,
    addresses: addresses.slice(0, limit),
    isNearestFallback,
    telemetry: {
      coldStart,
      initMs: Number(initMs.toFixed(2)),
      stage1Ms: Number(stage1Ms.toFixed(2)),
      stage2Ms: Number(stage2Ms.toFixed(2)),
      r2RangeBytes,
      corridorsScanned: corridors.length,
    },
  };
}

export function resetIsolateCache() {
  isolateCache = null;
  initPromise = null;
}

export interface EdgeReverseGeocodeResponse {
  lat: number;
  lon: number;
  matches: ReverseGeocodeMatch[];
  telemetry: {
    coldStart: boolean;
    initMs: number;
    stage1Ms: number;
    stage2Ms: number;
    r2RangeBytes: number;
    corridorsProbed: number;
  };
}

export async function edgeReverseGeocode(
  bucket: R2Bucket,
  prefix: string,
  lat: number,
  lon: number,
  limit = 5,
  probeCorridors = 5,
  maxDistanceMeters = 5000,
): Promise<EdgeReverseGeocodeResponse> {
  const { state, coldStart, initMs } = await getIsolateIndex(bucket, prefix);

  const t1 = performance.now();
  const nearestCorridors = state.reader.findNearestCorridors(
    lat,
    lon,
    probeCorridors,
  );
  const stage1Ms = performance.now() - t1;

  const t2 = performance.now();
  const slices = await Promise.all(
    nearestCorridors.map(async (corridor) => ({
      corridor,
      slice: await readCorridorLeavesFromR2(bucket, prefix, corridor),
    })),
  );
  const stage2Ms = performance.now() - t2;

  let r2RangeBytes = 0;
  const candidates: ReverseGeocodeMatch[] = [];
  for (const { corridor, slice } of slices) {
    r2RangeBytes += slice.byteLength;
    for (const leaf of slice.leaves) {
      const dist = haversineMeters(lat, lon, leaf.lat, leaf.lon);
      if (dist <= maxDistanceMeters) {
        candidates.push({
          address: resolveAddress(corridor, leaf),
          distanceMeters: Number(dist.toFixed(1)),
        });
      }
    }
  }

  candidates.sort((a, b) => a.distanceMeters - b.distanceMeters);

  return {
    lat,
    lon,
    matches: candidates.slice(0, limit),
    telemetry: {
      coldStart,
      initMs: Number(initMs.toFixed(2)),
      stage1Ms: Number(stage1Ms.toFixed(2)),
      stage2Ms: Number(stage2Ms.toFixed(2)),
      r2RangeBytes,
      corridorsProbed: nearestCorridors.length,
    },
  };
}
