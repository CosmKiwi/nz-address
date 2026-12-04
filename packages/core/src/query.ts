import type {
  AddressLeaf,
  CorridorResult,
  LeafMatchResult,
  ParsedAddressNumber,
  ParsedAddressQuery,
  ResolvedAddress,
} from "./types.js";

/**
 * Strips diacritics/macrons and lowercases for deterministic ASCII matching.
 */
export function foldText(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export const STREET_TYPE_ABBREVIATIONS: Record<string, string> = {
  rd: "road",
  st: "street",
  ave: "avenue",
  av: "avenue",
  dr: "drive",
  pde: "parade",
  pl: "place",
  cres: "crescent",
  cr: "crescent",
  tce: "terrace",
  ter: "terrace",
  ln: "lane",
  ct: "court",
  cl: "close",
  gr: "grove",
  grv: "grove",
  sq: "square",
  hwy: "highway",
  sh: "state highway",
  blvd: "boulevard",
  esp: "esplanade",
  espl: "esplanade",
  hts: "heights",
  pkwy: "parkway",
  qy: "quay",
  vw: "view",
  vws: "views",
  wk: "walk",
  wy: "way",
  gdns: "gardens",
  pt: "point",
  mt: "mount",
};

/**
 * Parses a natural NZ address input such as:
 * - "14"
 * - "14B Oriental Parade"
 * - "2/14B Oriental Pde, Wellington"
 * - "Unit 2, 14 Oriental Parade"
 * - "Oriental Parade"
 */
export function parseAddressQuery(input: string): ParsedAddressQuery {
  const raw = input;
  const trimmed = input.trim();
  if (!trimmed) {
    return { raw, numberPart: null, roadQuery: "" };
  }

  // Case 1: "Unit 2, 14B Oriental..." or "Flat 2 14 Oriental..."
  const unitWordMatch = trimmed.match(
    /^(?:unit|flat|apt|apartment|suite)\s+(\d{1,3})[\s,/-]+(\d{1,5})([a-zA-Z])?(?:-\d{1,5})?(?:[\s,]+(.*))?$/i,
  );
  if (unitWordMatch) {
    const unit = Number.parseInt(unitWordMatch[1], 10);
    const num = Number.parseInt(unitWordMatch[2], 10);
    const suffix = unitWordMatch[3]?.toUpperCase();
    const roadQuery = (unitWordMatch[4] || "").trim();
    return {
      raw,
      numberPart: {
        raw: `${unit}/${num}${suffix || ""}`,
        unit,
        num,
        suffix,
      },
      roadQuery,
    };
  }

  // Case 2: "2/14B Oriental..." or "14B Oriental..." or "14-16 Oriental..." or "14"
  const leadingNumMatch = trimmed.match(
    /^(?:(\d{1,3})\s*\/\s*)?(\d{1,5})([a-zA-Z])?(?:-\d{1,5})?(?:$|[\s,]+(.*))$/,
  );
  if (leadingNumMatch) {
    const unit = leadingNumMatch[1]
      ? Number.parseInt(leadingNumMatch[1], 10)
      : undefined;
    const num = Number.parseInt(leadingNumMatch[2], 10);
    const suffix = leadingNumMatch[3]?.toUpperCase();
    const roadQuery = (leadingNumMatch[4] || "").trim();
    const rawNum = `${unit !== undefined ? `${unit}/` : ""}${num}${suffix || ""}`;
    return {
      raw,
      numberPart: { raw: rawNum, unit, num, suffix },
      roadQuery,
    };
  }

  // Case 3: Street-first query ("Oriental Parade", "Queen St Auckland")
  return {
    raw,
    numberPart: null,
    roadQuery: trimmed,
  };
}

/**
 * Matches a user's number input against a corridor's unpacked address leaves.
 */
export function matchLeaves(
  leaves: AddressLeaf[],
  numberQuery: string | ParsedAddressNumber,
  limit = 12,
): LeafMatchResult {
  if (leaves.length === 0) {
    return { exact: null, matches: [], isNearestFallback: false };
  }

  let parsed: ParsedAddressNumber | null = null;
  let normalizedRaw = "";

  if (typeof numberQuery === "string") {
    normalizedRaw = numberQuery.trim().toUpperCase();
    if (!normalizedRaw) {
      return {
        exact: null,
        matches: leaves.slice(0, limit),
        isNearestFallback: false,
      };
    }
    const q = parseAddressQuery(normalizedRaw);
    parsed = q.numberPart;
  } else {
    parsed = numberQuery;
    normalizedRaw = numberQuery.raw.trim().toUpperCase();
  }

  let exact: AddressLeaf | null = null;
  const exactNumMatches: AddressLeaf[] = [];
  const prefixMatches: AddressLeaf[] = [];

  for (const leaf of leaves) {
    const labelUpper = leaf.label.toUpperCase();
    if (labelUpper === normalizedRaw) {
      exact = leaf;
      continue;
    }

    if (parsed) {
      const sameNum = leaf.num === parsed.num;
      const unitMatches =
        parsed.unit === undefined || leaf.unit === parsed.unit;
      const suffixMatches =
        parsed.suffix === undefined || leaf.suffix === parsed.suffix;

      if (sameNum && unitMatches && suffixMatches) {
        exactNumMatches.push(leaf);
        continue;
      }

      // Prefix match on base number (e.g. typing "14" matches "140", "142")
      if (
        parsed.unit === undefined &&
        parsed.suffix === undefined &&
        String(leaf.num).startsWith(String(parsed.num))
      ) {
        prefixMatches.push(leaf);
        continue;
      }
    } else if (labelUpper.startsWith(normalizedRaw)) {
      prefixMatches.push(leaf);
    }
  }

  const combined: AddressLeaf[] = [];
  const seenLabels = new Set<string>();
  const pushUnique = (leaf: AddressLeaf) => {
    const key = leaf.label.toUpperCase();
    if (!seenLabels.has(key)) {
      seenLabels.add(key);
      combined.push(leaf);
    }
  };

  if (exact) pushUnique(exact);
  for (const l of exactNumMatches) pushUnique(l);
  for (const l of prefixMatches) pushUnique(l);

  if (combined.length > 0) {
    return {
      exact,
      matches: combined.slice(0, limit),
      isNearestFallback: false,
    };
  }

  // Fallback: return the nearest valid numbers on this corridor
  if (parsed) {
    const targetNum = parsed.num;
    const nearest = [...leaves]
      .sort(
        (a, b) =>
          Math.abs(a.num - targetNum) - Math.abs(b.num - targetNum) ||
          a.num - b.num,
      )
      .slice(0, Math.min(limit, 8));
    return {
      exact: null,
      matches: nearest,
      isNearestFallback: true,
    };
  }

  return {
    exact: null,
    matches: leaves.slice(0, limit),
    isNearestFallback: true,
  };
}

export function formatCorridorStreet(corridor: CorridorResult): string {
  return corridor.roadType
    ? `${corridor.roadName} ${corridor.roadType}`
    : corridor.roadName;
}

export function formatCorridorLocality(corridor: CorridorResult): string {
  if (corridor.suburb && corridor.cityOrTa) {
    if (corridor.suburb.toLowerCase() === corridor.cityOrTa.toLowerCase()) {
      return corridor.suburb;
    }
    return `${corridor.suburb}, ${corridor.cityOrTa}`;
  }
  return corridor.suburb || corridor.cityOrTa || "";
}

export function resolveAddress(
  corridor: CorridorResult,
  leaf: AddressLeaf,
): ResolvedAddress {
  const street = formatCorridorStreet(corridor);
  const streetAddress = `${leaf.label} ${street}`.trim();
  const locality = formatCorridorLocality(corridor);
  const fullAddress = locality
    ? `${streetAddress}, ${locality}`
    : streetAddress;

  return {
    fullAddress,
    streetAddress,
    suburb: corridor.suburb,
    cityOrTa: corridor.cityOrTa,
    corridor,
    leaf,
    lon: leaf.lon,
    lat: leaf.lat,
  };
}
