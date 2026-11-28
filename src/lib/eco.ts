import ecoRaw from '../data/eco.json';

export interface EcoEntry {
  eco: string;
  name: string;
}

const exactMap = ecoRaw as unknown as Record<string, [string, string]>;
const fallback3Map = new Map<string, [string, string]>();

for (const [fen4, val] of Object.entries(exactMap)) {
  const fen3 = fen4.split(' ').slice(0, 3).join(' ');
  if (!fallback3Map.has(fen3)) {
    fallback3Map.set(fen3, val);
  }
}

export function normalizeFen4(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function lookupOpening(fen: string): EcoEntry | null {
  const parts = fen.split(' ');
  const fen4 = parts.slice(0, 4).join(' ');
  const exact = exactMap[fen4];
  if (exact) {
    return { eco: exact[0], name: exact[1] };
  }
  const fen3 = parts.slice(0, 3).join(' ');
  const fb = fallback3Map.get(fen3);
  if (fb) {
    return { eco: fb[0], name: fb[1] };
  }
  return null;
}

export const ECO_ENTRY_COUNT = Object.keys(exactMap).length;
