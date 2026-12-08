export interface Announcement {
  eventId: number;
  content: string;
}

async function send(url: string, content: string): Promise<boolean> {
  const request = () =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    });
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
  for (const { eventId, content } of list) {
    let delivered = false;
    try {
      delivered = await send(url, content);
    } catch {
      delivered = false;
    }
    if (!delivered) {
      console.warn("Discord post failed for event", eventId);
      await db.prepare("DELETE FROM events WHERE id = ?1").bind(eventId).run();
    }
  }
}
