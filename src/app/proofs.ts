/** Proof screenshots: each player's list, uploading and removing. */
import { MAX_PROOF_BYTES, type Proof } from "../../shared/proofs";
import type { Value } from "../../shared/types";

/** Progress the server changed along with a screenshot. */
export type Outcome = { error: string } | { values: Record<string, Value> };

const OFFLINE = "Could not reach the server. Check your connection.";
const NONE: Proof[] = [];

export function createProofs(fetcher: typeof fetch = (...args) => fetch(...args)) {
  const listeners = new Set<() => void>();
  const lists = new Map<number, Proof[]>();
  // Cached, so a component re-renders only when its own group changes.
  const groups = new Map<string, Proof[]>();

  const set = (playerId: number, list: Proof[]) => {
    lists.set(playerId, list);
    for (const key of groups.keys()) if (key.startsWith(`${playerId}:`)) groups.delete(key);
    listeners.forEach((listener) => listener());
  };

  const errorFrom = async (response: Response) => {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    return body?.error ?? "The server refused that";
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    forGroup(playerId: number | null, groupId: string): Proof[] {
      if (playerId === null) return NONE;
      const key = `${playerId}:${groupId}`;
      let found = groups.get(key);
      if (!found) {
        found = lists.get(playerId)?.filter((p) => p.groupId === groupId) ?? NONE;
        groups.set(key, found);
      }
      return found;
    },
    async load(playerId: number) {
      try {
        const response = await fetcher(`/api/players/${playerId}/proofs`);
        if (!response.ok) return;
        set(playerId, ((await response.json()) as { proofs: Proof[] }).proofs);
      } catch {
        // Offline: keep whatever was loaded before.
      }
    },
    /** `claims` says what the image shows: a task id, or "id:value". */
    async upload(
      playerId: number,
      groupId: string,
      claims: string[],
      image: Blob,
    ): Promise<Outcome> {
      const query = new URLSearchParams({
        group: groupId,
        tasks: claims.join(","),
        updatedAt: String(Date.now()),
      });
      try {
        const response = await fetcher(`/api/players/${playerId}/proofs?${query}`, {
          method: "POST",
          headers: { "content-type": image.type },
          body: image,
        });
        if (!response.ok) return { error: await errorFrom(response) };
        const { values, ...proof } = (await response.json()) as Proof & {
          values: Record<string, Value>;
        };
        set(playerId, [...(lists.get(playerId) ?? []), proof]);
        return { values };
      } catch {
        return { error: OFFLINE };
      }
    },
    async remove(playerId: number, proofId: number): Promise<Outcome> {
      try {
        const response = await fetcher(`/api/players/${playerId}/proofs/${proofId}`, {
          method: "DELETE",
        });
        if (!response.ok) return { error: await errorFrom(response) };
        const { values } = (await response.json()) as { values: Record<string, Value> };
        set(playerId, (lists.get(playerId) ?? []).filter((p) => p.id !== proofId));
        return { values };
      } catch {
        return { error: OFFLINE };
      }
    },
  };
}

const LONGEST_SIDE = 2560;

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** Re-encodes a screenshot to fit the limit. This also drops file metadata. */
export async function shrink(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.9, 0.75, 0.6]) {
    let blob = await encode(canvas, "image/webp", quality);
    // Browsers that cannot write WebP, such as Safari, return PNG instead.
    if (blob?.type !== "image/webp") blob = await encode(canvas, "image/jpeg", quality);
    if (blob && blob.size <= MAX_PROOF_BYTES) return blob;
  }
  throw new Error("That image is too large even after shrinking");
}
