/** Limits and file checks for proof screenshots, used by browser and Worker. */
export const MAX_PROOF_BYTES = 2 * 1024 * 1024;
/** Counts removed images too, because they are still stored. */
export const MAX_PROOFS_PER_PLAYER = 1000;

export const PROOF_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type ProofType = (typeof PROOF_TYPES)[number];

export interface Proof {
  id: number;
  groupId: string;
  taskIds: string[];
  createdAt: number;
}

/** The type according to the file's first bytes, whatever the sender claims. */
export function sniffImage(bytes: Uint8Array): ProofType | null {
  const has = (offset: number, ...expected: number[]) =>
    expected.every((byte, i) => bytes[offset + i] === byte);
  if (has(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (has(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  // "RIFF" <size> "WEBP"
  if (has(0, 0x52, 0x49, 0x46, 0x46) && has(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}
