import type { ProofType } from "../shared/proofs";

export interface Screenshot {
  bytes: Uint8Array<ArrayBuffer>;
  type: ProofType;
}

export interface Announcement {
  eventId: number;
  content: string;
  screenshot?: Screenshot;
}

/** Stops a name or title being read as formatting, such as a_b becoming italic. */
export const escapeMarkdown = (text: string) => text.replace(/[\\*_~`|>]/g, "\\$&");

/** A file has to be sent as a form, with the message beside it. */
function body({ content, screenshot }: Announcement): RequestInit {
  const message = JSON.stringify({ content, allowed_mentions: { parse: [] } });
  if (!screenshot) return { headers: { "content-type": "application/json" }, body: message };
  const form = new FormData();
  form.set("payload_json", message);
  const extension = screenshot.type.split("/")[1];
  const file = new Blob([screenshot.bytes], { type: screenshot.type });
  form.set("files[0]", file, `proof.${extension}`);
  return { body: form };
}

async function send(url: string, announcement: Announcement): Promise<boolean> {
  const request = () => fetch(url, { method: "POST", ...body(announcement) });
  let response = await request();
  if (response.status === 429) {
    const wait = Math.min(Number(response.headers.get("retry-after")) || 1, 10);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    response = await request();
  }
  return response.ok;
}

/**
 * Posts in order. If a post fails, its event row is removed so that finishing
 * the same thing again can announce it. The webhook URL is never logged.
 */
export async function announce(db: D1Database, url: string, list: Announcement[]): Promise<void> {
  for (const announcement of list) {
    const { eventId } = announcement;
    let delivered = false;
    try {
      delivered = await send(url, announcement);
    } catch {
      delivered = false;
    }
    if (!delivered) {
      console.warn("Discord post failed for event", eventId);
      await db.prepare("DELETE FROM events WHERE id = ?1").bind(eventId).run();
    }
  }
}
