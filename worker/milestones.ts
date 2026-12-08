import { categories, categoryOfGroup } from "../shared/data";
import { categoryStats, groupStats, isCategoryComplete } from "../shared/rules";
import { categoryPoints, formatPoints, isScoringMode } from "../shared/scoring";
import type { Group, Values } from "../shared/types";
import { announce, escapeMarkdown, type Announcement, type Screenshot } from "./discord";

export interface DiscordEnv {
  TOTUS_DB: D1Database;
  DISCORD_WEBHOOK_URL?: string;
  DISCORD_ENABLED?: string;
  DISCORD_SCORING_MODE?: string;
}

type EventKind = "group_finished" | "category_complete";

/** Records a transition and returns its id, or null if it was recorded before. */
async function claim(
  db: D1Database,
  playerId: number,
  kind: EventKind,
  refId: string,
): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT OR IGNORE INTO events (profile_id, kind, ref_id, created_at)
       VALUES (?1, ?2, ?3, ?4) RETURNING id`,
    )
    .bind(playerId, kind, refId, Date.now())
    .first<{ id: number }>();
  return row?.id ?? null;
}

function totalPoints(values: Values, env: DiscordEnv): string {
  const mode = isScoringMode(env.DISCORD_SCORING_MODE) ? env.DISCORD_SCORING_MODE : "tasks";
  const total = categories.reduce(
    (sum, c) => sum + categoryPoints(c.points, categoryStats(c, values), mode),
    0,
  );
  return formatPoints(total);
}

/**
 * Records a newly finished group or category, and posts it if wanted, with the
 * screenshot that finished it.
 */
export async function recordMilestones(
  env: DiscordEnv,
  ctx: ExecutionContext,
  player: { id: number; name: string; announce: boolean },
  group: Group,
  values: Values,
  screenshot: Screenshot,
): Promise<void> {
  const db = env.TOTUS_DB;
  const category = categoryOfGroup.get(group.id)!;
  const who = `**${escapeMarkdown(player.name)}**`;
  const found: Announcement[] = [];

  if (groupStats(group, values).finished) {
    const eventId = await claim(db, player.id, "group_finished", group.id);
    if (eventId !== null) {
      found.push({
        eventId,
        content: `${who} finished a group: ${escapeMarkdown(group.title)}\nCategory: ${category.name}\nPoints: ${totalPoints(values, env)}/100`,
      });
    }
  }
  if (isCategoryComplete(categoryStats(category, values))) {
    const eventId = await claim(db, player.id, "category_complete", category.id);
    if (eventId !== null) {
      found.push({
        eventId,
        content: `${who} completed a category: ${category.name}\nPoints: ${totalPoints(values, env)}/100`,
      });
    }
  }

  const posting = env.DISCORD_ENABLED === "true" && player.announce;
  if (found.length && posting && env.DISCORD_WEBHOOK_URL) {
    // Once is enough when one upload finishes a group and its category.
    found[0].screenshot = screenshot;
    ctx.waitUntil(announce(db, env.DISCORD_WEBHOOK_URL, found));
  }
}
