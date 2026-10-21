// packages/core/src/range.ts

export interface RangeRequestOptions {
  url: string;
  startByte: number;
  byteLength: number;
  fetchFn?: typeof fetch;
}

export async function fetchByteRange({
  url,
  startByte,
  byteLength,
  fetchFn = fetch,
}: RangeRequestOptions): Promise<ArrayBuffer> {
  const endByte = startByte + byteLength - 1;
  const res = await fetchFn(url, {
    headers: { Range: `bytes=${startByte}-${endByte}` },
  });

  if (res.status !== 206 && res.status !== 200) {
    throw new Error(
      `Failed HTTP Range request for ${url} (bytes=${startByte}-${endByte}): HTTP ${res.status} ${res.statusText}`,
    );
  }

  return res.arrayBuffer();
}
