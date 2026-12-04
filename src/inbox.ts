import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Forum } from "./discord.js";

export const RESULTS = ["accepted", "done", "no_action"] as const;
export type Result = (typeof RESULTS)[number];
interface Entry { rev: string; result: Result; note: string; at: string; bot?: true }
type State = Record<string, Record<string, Entry>>; // post ID -> message ID -> entry
type Read = Awaited<ReturnType<Forum["readPost"]>>["messages"][number];

/** Changes when the text or the attachments change. Links are left out because they expire. */
export const revOf = (m: Pick<Read, "content" | "attachments">) =>
  createHash("sha256").update(JSON.stringify([m.content, m.attachments.map((a) => [a.filename, a.size])])).digest("hex").slice(0, 16);
const DELETED = "deleted";

/** Remembers which member comments were handled, and in which wording. Message text is not stored. */
export class Inbox {
  constructor(private readonly forum: Forum, private readonly file: string) {}

  private load(): State {
    let text: string;
    try { text = fs.readFileSync(this.file, "utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw e;
    }
    // Never fall back to an empty record: every old comment would look new again.
    try { return JSON.parse(text) as State; } catch { throw new Error("The handled-comment record is damaged. Nothing was changed."); }
  }

  private async readAll(postId: string) {
    const out: Read[] = [];
    for (let after: string | undefined; ;) {
      const r = await this.forum.readPost(postId, { afterId: after, limit: 200 });
      out.push(...r.messages);
      if (!r.has_more) return out;
      after = r.next_after_message_id;
    }
  }

  async check() {
    const { posts } = await this.forum.listPosts({ includeArchived: true, limit: Infinity });
    const read = new Map<string, Read[]>();
    for (const p of posts) read.set(p.post_id, await this.readAll(p.post_id));
    const state = this.load(); // after the reads, so marks made meanwhile count
    const changes: unknown[] = [], open: unknown[] = [];
    for (const p of posts) {
      const known = state[p.post_id] ?? {}, all = read.get(p.post_id)!;
      const at = { post_id: p.post_id, title: p.title };
      for (const m of all) {
        if (m.mine) continue;
        const rev = revOf(m), old = known[m.message_id];
        if (!old || old.rev !== rev) changes.push({ kind: old ? "edited" : "new", ...at, rev, ...(old ? { previous: { result: old.result, note: old.note } } : {}), ...m });
        else if (old.result === "accepted") open.push({ ...at, message_id: m.message_id, rev, note: old.note });
      }
      const present = new Set(all.map((m) => m.message_id));
      for (const [id, e] of Object.entries(known))
        if (!present.has(id) && e.rev !== DELETED && !e.bot) changes.push({ kind: "deleted", ...at, message_id: id, rev: DELETED, previous: { result: e.result, note: e.note } });
    }
    const missing_posts = Object.keys(state).filter((id) => !read.has(id));
    return { changes, open, missing_posts };
  }

  /** Drops comments (members' or the bot's) already marked done or no_action in their current wording. Open (accepted) ones stay. */
  skipHandled<T extends Pick<Read, "message_id" | "content" | "attachments">>(postId: string, messages: T[]) {
    const known = this.load()[postId] ?? {};
    const kept = messages.filter((m) => {
      const e = known[m.message_id];
      return !e || e.result === "accepted" || e.rev !== revOf(m);
    });
    return { kept, skipped: messages.length - kept.length };
  }

  async mark(postId: string, messageId: string, rev: string, result: Result, note: string) {
    const m = (await this.readAll(postId)).find((x) => x.message_id === messageId);
    if (m?.mine && result === "accepted") throw new Error("The bot's own message can only be marked done or no_action.");
    const now = m ? revOf(m) : DELETED;
    if (now !== rev) throw new Error(`The comment changed since it was read (now ${now}). Run check_updates again.`);
    const state = this.load();
    if (!m && !state[postId]?.[messageId]) throw new Error("No such comment in that post.");
    const bot = m ? m.mine : state[postId]![messageId]!.bot;
    (state[postId] ??= {})[messageId] = { rev, result, note, at: new Date().toISOString(), ...(bot ? { bot: true as const } : {}) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + ".tmp", JSON.stringify(state, null, 1));
    fs.renameSync(this.file + ".tmp", this.file);
    return { post_id: postId, message_id: messageId, result };
  }
}
