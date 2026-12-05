// packages/core/src/range.ts

export interface RangeRequestOptions {
  url: string;
  startByte: number;
  byteLength: number;
  fetchFn?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export async function fetchByteRange({
  url,
  startByte,
  byteLength,
  fetchFn = fetch,
}: RangeRequestOptions): Promise<ArrayBuffer> {
  if (byteLength <= 0) {
    return new ArrayBuffer(0);
  }

  const endByte = startByte + byteLength - 1;
  const res = await fetchFn(url, {
    headers: { Range: `bytes=${startByte}-${endByte}` },
  });

  if (res.status === 206) {
    const contentRange = res.headers.get("content-range");
    if (contentRange) {
      const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange.trim());
      if (m) {
        const respStart = Number.parseInt(m[1], 10);
        const respEnd = Number.parseInt(m[2], 10);
        if (respStart !== startByte || respEnd !== endByte) {
          throw new Error(
            `Unexpected Content-Range "${contentRange}" for ${url} (requested bytes=${startByte}-${endByte})`,
          );
        }
      }
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength !== byteLength) {
      throw new Error(
        `Truncated HTTP 206 response for ${url}: expected ${byteLength} bytes, got ${buf.byteLength}`,
      );
    }
    return buf;
  }

  if (res.status === 200) {
    // Fallback if an intermediary or static server ignored the Range header
    const full = await res.arrayBuffer();
    if (full.byteLength < startByte + byteLength) {
      throw new Error(
        `HTTP 200 payload too small for ${url}: needed ${startByte + byteLength} bytes, got ${full.byteLength}`,
      );
    }
    return full.slice(startByte, startByte + byteLength);
  }

  throw new Error(
    `Failed HTTP Range request for ${url} (bytes=${startByte}-${endByte}): HTTP ${res.status} ${res.statusText}`,
  );
}
