import { describe, expect, test } from "bun:test";
import {
  boundedEditDistance,
  fetchByteRange,
  foldText,
  formatCorridorLocality,
  formatCorridorStreet,
  haversineMeters,
  isValidWgs84,
  isWithinNzBbox,
  matchLeaves,
  normalizeRoadQuery,
  parseAddressQuery,
  type AddressLeaf,
  type CorridorResult,
} from "../src/index.js";

describe("parseAddressQuery", () => {
  test("parses plain house numbers, suffixes, units, and street-first queries", () => {
    expect(parseAddressQuery("55 Cable St Wellington")).toEqual({
      raw: "55 Cable St Wellington",
      numberPart: { raw: "55", unit: undefined, num: 55, suffix: undefined },
      roadQuery: "Cable St Wellington",
    });

    expect(parseAddressQuery("14B Oriental Parade")).toEqual({
      raw: "14B Oriental Parade",
      numberPart: { raw: "14B", unit: undefined, num: 14, suffix: "B" },
      roadQuery: "Oriental Parade",
    });

    expect(parseAddressQuery("2/14B Cable St")).toEqual({
      raw: "2/14B Cable St",
      numberPart: { raw: "2/14B", unit: 2, num: 14, suffix: "B" },
      roadQuery: "Cable St",
    });

    expect(parseAddressQuery("Unit 2, 14B Cable St")).toEqual({
      raw: "Unit 2, 14B Cable St",
      numberPart: { raw: "2/14B", unit: 2, num: 14, suffix: "B" },
      roadQuery: "Cable St",
    });

    expect(parseAddressQuery("Flat 1 34 Queen St")).toEqual({
      raw: "Flat 1 34 Queen St",
      numberPart: { raw: "1/34", unit: 1, num: 34, suffix: undefined },
      roadQuery: "Queen St",
    });

    expect(parseAddressQuery("14-16 Queen St")).toEqual({
      raw: "14-16 Queen St",
      numberPart: { raw: "14", unit: undefined, num: 14, suffix: undefined },
      roadQuery: "Queen St",
    });

    expect(parseAddressQuery("Cable Street")).toEqual({
      raw: "Cable Street",
      numberPart: null,
      roadQuery: "Cable Street",
    });

    expect(parseAddressQuery("   ")).toEqual({
      raw: "   ",
      numberPart: null,
      roadQuery: "",
    });
  });
});

describe("normalizeRoadQuery & foldText", () => {
  test("strips macrons and normalizes SH, Mt, Pt, Saint, and trailing dual city aliases", () => {
    expect(foldText("Māngere")).toBe("mangere");
    expect(foldText("Ōtāhuhu")).toBe("otahuhu");

    expect(normalizeRoadQuery("SH1")).toBe("1 state highway");
    expect(normalizeRoadQuery("SH 10 Kerikeri")).toBe("10 state highway kerikeri");
    expect(normalizeRoadQuery("State Highway 16")).toBe("16 state highway");
    expect(normalizeRoadQuery("Mt Eden Rd")).toBe("mount eden rd");
    expect(normalizeRoadQuery("Pt Chevalier Rd")).toBe("point chevalier rd");
    expect(normalizeRoadQuery("Saint Johns Rd")).toBe("st johns rd");
    expect(normalizeRoadQuery("Wanganui River Rd")).toBe("whanganui river rd");

    // Trailing city aliases normalize, but road names like "Poneke Drive" are preserved
    expect(normalizeRoadQuery("Cable St Pōneke")).toBe("cable st wellington");
    expect(normalizeRoadQuery("Cable St Te Whanganui-a-Tara")).toBe(
      "cable st wellington",
    );
    expect(normalizeRoadQuery("Poneke Drive")).toBe("poneke drive");
  });
});

describe("matchLeaves", () => {
  const leaves: AddressLeaf[] = [
    { label: "52", unit: 0, num: 52, suffix: "", lon: 174.78, lat: -41.29 },
    { label: "55", unit: 0, num: 55, suffix: "", lon: 174.78, lat: -41.29 },
    { label: "55A", unit: 0, num: 55, suffix: "A", lon: 174.78, lat: -41.29 },
    { label: "1/55", unit: 1, num: 55, suffix: "", lon: 174.78, lat: -41.29 },
    { label: "1/55", unit: 1, num: 55, suffix: "", lon: 174.78, lat: -41.29 }, // duplicate label
    { label: "554", unit: 0, num: 554, suffix: "", lon: 174.78, lat: -41.29 },
  ];

  test("returns exact match first, deduplicates labels, and falls back to nearest", () => {
    const resExact = matchLeaves(leaves, "55");
    expect(resExact.exact?.label).toBe("55");
    expect(resExact.isNearestFallback).toBe(false);
    expect(resExact.matches.map((l) => l.label)).toEqual([
      "55",
      "55A",
      "1/55",
      "554",
    ]);

    const resNearest = matchLeaves(leaves, "53");
    expect(resNearest.exact).toBeNull();
    expect(resNearest.isNearestFallback).toBe(true);
    expect(resNearest.matches[0]?.label).toBe("52");
  });
});

describe("distance, edit distance, formatting, and WGS84 guards", () => {
  test("boundedEditDistance handles transpositions and maxDist cutoff", () => {
    expect(boundedEditDistance("cable", "cable", 1)).toBe(0);
    expect(boundedEditDistance("cabble", "cable", 1)).toBe(1);
    expect(boundedEditDistance("calbe", "cable", 1)).toBe(1); // transposition
    expect(boundedEditDistance("wellington", "auckland", 2)).toBeGreaterThan(2);
  });

  test("haversineMeters & WGS84 / NZ bbox checks", () => {
    expect(haversineMeters(-41.290659, 174.78167, -41.290659, 174.78167)).toBe(0);
    // ~1.45 km between Te Papa and Parliament
    const dist = haversineMeters(-41.290659, 174.78167, -41.2784, 174.7767);
    expect(dist).toBeGreaterThan(1300);
    expect(dist).toBeLessThan(1600);

    expect(isValidWgs84(-41.29, 174.78)).toBe(true);
    expect(isValidWgs84(95, 174.78)).toBe(false);
    expect(isValidWgs84(-41.29, 200)).toBe(false);
    expect(isValidWgs84(Number.POSITIVE_INFINITY, 174.78)).toBe(false);
    expect(isValidWgs84(null, 174.78)).toBe(false);
    expect(isValidWgs84("", 174.78)).toBe(false);

    expect(isWithinNzBbox(-41.29, 174.78)).toBe(true);
    expect(isWithinNzBbox(-33.86, 151.2)).toBe(false); // Sydney
    expect(isWithinNzBbox(0, 0)).toBe(false);
  });

  test("formatCorridorStreet handles State Highways cleanly", () => {
    const sh: CorridorResult = {
      id: 1,
      roadName: "10",
      roadType: "State Highway",
      suburb: "Kerikeri",
      cityOrTa: "Kerikeri",
      leafCount: 10,
      leafOffset: 0,
      maxNum: 100,
      centroidLon: 173.95,
      centroidLat: -35.22,
    };
    expect(formatCorridorStreet(sh)).toBe("State Highway 10");
    expect(formatCorridorLocality(sh)).toBe("Kerikeri");
  });
});

describe("fetchByteRange", () => {
  const full = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

  test("handles 206 exact, 200 full slice, truncated 206, and bad Content-Range", async () => {
    const ok206 = await fetchByteRange({
      url: "https://example.test/numbers.bin",
      startByte: 2,
      byteLength: 4,
      fetchFn: async () =>
        new Response(full.slice(2, 6), {
          status: 206,
          headers: { "Content-Range": "bytes 2-5/10" },
        }),
    });
    expect(Array.from(new Uint8Array(ok206))).toEqual([2, 3, 4, 5]);

    const ok200 = await fetchByteRange({
      url: "https://example.test/numbers.bin",
      startByte: 3,
      byteLength: 3,
      fetchFn: async () => new Response(full, { status: 200 }),
    });
    expect(Array.from(new Uint8Array(ok200))).toEqual([3, 4, 5]);

    await expect(
      fetchByteRange({
        url: "https://example.test/numbers.bin",
        startByte: 0,
        byteLength: 6,
        fetchFn: async () => new Response(full.slice(0, 3), { status: 206 }),
      }),
    ).rejects.toThrow("Truncated HTTP 206");

    await expect(
      fetchByteRange({
        url: "https://example.test/numbers.bin",
        startByte: 2,
        byteLength: 4,
        fetchFn: async () =>
          new Response(full.slice(0, 4), {
            status: 206,
            headers: { "Content-Range": "bytes 0-3/10" },
          }),
      }),
    ).rejects.toThrow("Unexpected Content-Range");

    await expect(
      fetchByteRange({
        url: "https://example.test/numbers.bin",
        startByte: 2,
        byteLength: 4,
        fetchFn: async () => new Response("Range Not Satisfiable", { status: 416 }),
      }),
    ).rejects.toThrow("HTTP 416");
  });
});
