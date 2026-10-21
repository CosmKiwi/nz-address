import fs from "node:fs";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";

async function downloadLinzAddresses(apiKey: string, outputPath: string) {
  const LAYER_ID = "105689"; // NZ Addresses
  const url = `https://data.linz.govt.nz/services/api/v1/layers/${LAYER_ID}/csv?api_key=${apiKey}`;

  console.log("📥 Fetching latest raw NZ Addresses CSV from LINZ API...");
  const res = await fetch(url);

  if (!res.ok) {
    throw new Error(
      `Failed to download LINZ data: HTTP ${res.status} ${res.statusText}`,
    );
  }

  const fileStream = fs.createWriteStream(outputPath);
  // @ts-ignore
  await finished(Readable.fromWeb(res.body!).pipe(fileStream));
  console.log(`✅ Download complete: ${outputPath}`);
}

const apiKey = process.env.LINZ_API_KEY;
if (!apiKey) {
  console.error("Missing LINZ_API_KEY environment variable");
  process.exit(1);
}

downloadLinzAddresses(apiKey, "./nz-addresses.csv").catch(console.error);
