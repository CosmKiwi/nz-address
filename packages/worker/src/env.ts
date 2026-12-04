export interface R2Range {
  offset?: number;
  length?: number;
  suffix?: number;
}

export interface R2ObjectBody {
  key: string;
  size: number;
  etag?: string;
  body: ReadableStream<Uint8Array>;
  arrayBuffer(): Promise<ArrayBuffer>;
  json<T = unknown>(): Promise<T>;
  text(): Promise<string>;
}

export interface R2Bucket {
  get(
    key: string,
    options?: { range?: R2Range },
  ): Promise<R2ObjectBody | null>;
  head(key: string): Promise<{ key: string; size: number; etag?: string } | null>;
}

export interface Env {
  ADDRESS_BUCKET: R2Bucket;
  BASE_PATH?: string;
  R2_PREFIX?: string;
}
