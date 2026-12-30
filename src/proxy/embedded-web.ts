export interface EmbeddedAssetEntry {
  contentType: string;
  base64: string;
}

export interface DecodedEmbeddedAsset {
  contentType: string;
  data: Buffer;
}

let embeddedAssets: Map<string, DecodedEmbeddedAsset> | null = null;

/**
 * Registers pre-bundled web dashboard assets in memory (used by standalone SEA builds).
 */
export function setEmbeddedWebAssets(entries: Record<string, EmbeddedAssetEntry>): void {
  const map = new Map<string, DecodedEmbeddedAsset>();
  for (const [key, entry] of Object.entries(entries)) {
    const normalized = key.startsWith('/') ? key : `/${key}`;
    map.set(normalized, {
      contentType: entry.contentType,
      data: Buffer.from(entry.base64, 'base64'),
    });
  }
  embeddedAssets = map;
}

export function getEmbeddedWebAssets(): Map<string, DecodedEmbeddedAsset> | null {
  return embeddedAssets;
}

export function clearEmbeddedWebAssets(): void {
  embeddedAssets = null;
}
