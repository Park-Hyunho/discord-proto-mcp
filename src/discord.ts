import { randomBytes } from "node:crypto";
import { applyMembers, type Members } from "./members.js";
import { MAX, split } from "./split.js";

const API = "https://discord.com/api/v10";
const FORUM = 15;
const PUBLIC_THREAD = 11;
export const DONE_EMOJI = "✅";

export interface Config { token: string; forumId: string; statusTags: string[]; members?: Members }
interface Tag { id: string; name: string }
interface Channel {
  id: string; type: number; name: string; guild_id: string; parent_id?: string; owner_id?: string;
  available_tags?: Tag[]; applied_tags?: string[]; last_message_id?: string; message_count?: number;
  thread_metadata?: { archived: boolean; locked: boolean; archive_timestamp: string };
}
interface Message {
  id: string; content: string; timestamp: string; edited_timestamp: string | null;
  author: { id: string; username: string; global_name?: string | null; bot?: boolean };
  attachments: { filename: string; content_type?: string; size: number; url: string }[];
  message_reference?: { message_id?: string };
}

export const isId = (s: string) => /^\d{17,20}$/.test(s);
/** Creation time encoded in a Discord ID. */
export const idTime = (id: string) => new Date(Number((BigInt(id) >> 22n) + 1420070400000n)).toISOString();

export class DiscordError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const HINT: Record<number, string> = {
  401: "The bot token is not valid.",
  403: "The bot lacks a permission here (View Channel, Read Message History, Send Messages / Create Posts, Send Messages in Threads, Add Reactions, or Manage Threads).",
  404: "Not found, or not visible to the bot.",
};

export class Forum {
  private me?: string;
  constructor(
    private readonly cfg: Config,
    private readonly http: typeof fetch = fetch,
    private readonly sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.http(API + path, {
          method,
          headers: {
            Authorization: `Bot ${this.cfg.token}`,
            "User-Agent": "DiscordBot (discord-proto-mcp, 0.1.0)",
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        // A write may have reached Discord even though the reply was lost, so only reads are retried.
        if (method === "GET" && attempt < 2) { await this.sleep(500 * (attempt + 1)); continue; }
        throw new DiscordError(`Network error on ${method}.${method === "GET" ? "" : " It may have gone through: read the forum or post before trying again."}`, 0);
      }
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
      const data = (await res.json().catch(() => ({}))) as { message?: string; retry_after?: number };
      if (res.status === 429 && attempt < 3 && (data.retry_after ?? 1) <= 30) {
        await this.sleep(Math.ceil((data.retry_after ?? 1) * 1000));
        continue;
      }
      if (res.status >= 500 && method === "GET" && attempt < 2) { await this.sleep(500 * (attempt + 1)); continue; }
      throw new DiscordError(`Discord ${res.status}: ${data.message ?? "error"}. ${HINT[res.status] ?? ""}`.trim(), res.status);
    }
  }

  private async forum(): Promise<Channel> {
    const c = await this.call<Channel>("GET", `/channels/${this.cfg.forumId}`);
    if (c.type !== FORUM) throw new Error("DISCORD_FORUM_ID is not a forum channel.");
    return c;
  }

  /** Every operation goes through here, so nothing outside the configured forum is reachable. */
  private async post(id: string): Promise<Channel> {
    if (!isId(id)) throw new Error("post_id must be a Discord ID.");
    const c = await this.call<Channel>("GET", `/channels/${id}`);
    if (c.type !== PUBLIC_THREAD || c.parent_id !== this.cfg.forumId) throw new Error("That post is not in the configured forum.");
    return c;
  }

  private async myId() { return (this.me ??= (await this.call<{ id: string }>("GET", "/users/@me")).id); }

  async listPosts(o: { tag?: string; updatedAfter?: string; includeArchived?: boolean; limit?: number }) {
    const forum = await this.forum();
    const names = new Map((forum.available_tags ?? []).map((t) => [t.id, t.name]));
    const tagId = o.tag ? this.tag(forum, o.tag).id : undefined;
    const active = await this.call<{ threads: Channel[] }>("GET", `/guilds/${forum.guild_id}/threads/active`);
    const found = new Map(active.threads.filter((t) => t.parent_id === forum.id).map((t) => [t.id, t]));
    if (o.includeArchived) {
      let before = "";
      for (let page = 0; page < 20; page++) {
        const r = await this.call<{ threads: Channel[]; has_more: boolean }>("GET", `/channels/${forum.id}/threads/archived/public?limit=100${before}`);
        for (const t of r.threads) found.set(t.id, t);
        const last = r.threads.at(-1)?.thread_metadata?.archive_timestamp;
        if (!r.has_more || !last) break;
        before = `&before=${encodeURIComponent(last)}`;
      }
    }
    const since = o.updatedAfter ? Date.parse(o.updatedAfter) : -Infinity;
    if (Number.isNaN(since)) throw new Error("updated_after must be an ISO date-time.");
    const posts = [...found.values()]
      .filter((t) => !tagId || t.applied_tags?.includes(tagId))
      .map((t) => ({
        post_id: t.id, title: t.name, tags: (t.applied_tags ?? []).map((i) => names.get(i) ?? i),
        author_id: t.owner_id, created_at: idTime(t.id), last_message_at: idTime(t.last_message_id ?? t.id),
        comments: t.message_count ?? 0, archived: t.thread_metadata?.archived ?? false,
      }))
      .filter((p) => Date.parse(p.last_message_at) > since)
      .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
    const limit = o.limit ?? 30;
    return { total: posts.length, posts: posts.slice(0, limit), available_tags: [...names.values()] };
  }

  async readPost(id: string, o: { afterId?: string; limit?: number }) {
    const t = await this.post(id);
    if (o.afterId && !isId(o.afterId)) throw new Error("after_message_id must be a Discord ID.");
    const limit = o.limit ?? 100;
    // Oldest first. The opening message of a forum post has the same ID as the post.
    let after = o.afterId ?? (BigInt(id) - 1n).toString();
    const out: Message[] = [];
    let more = false;
    for (;;) {
      const page = await this.call<Message[]>("GET", `/channels/${id}/messages?limit=100&after=${after}`);
      page.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
      out.push(...page);
      if (out.length > limit) { more = true; break; }
      if (page.length < 100) break;
      after = page[page.length - 1].id;
    }
    const me = await this.myId();
    const messages = out.slice(0, limit).map((m) => ({
      message_id: m.id, is_opening_post: m.id === id, mine: m.author.id === me,
      author: m.author.global_name ?? m.author.username, author_id: m.author.id,
      at: m.timestamp, edited_at: m.edited_timestamp, reply_to: m.message_reference?.message_id,
      content: m.content,
      attachments: m.attachments.map((a) => ({ filename: a.filename, type: a.content_type, size: a.size, url: a.url })),
    }));
    return { post_id: id, title: t.name, messages, has_more: more, next_after_message_id: more ? messages.at(-1)?.message_id : undefined };
  }

  async createPost(title: string, text: string, status: string) {
    const name = title.trim();
    if (!name || name.length > 100) throw new Error("title must be 1 to 100 characters.");
    if (!text.trim() || text.length > MAX) throw new Error(`message must be 1 to ${MAX} characters.`);
    if (!this.cfg.statusTags.includes(status)) throw new Error(`Status must be one of: ${this.cfg.statusTags.join(", ")}`);
    const forum = await this.forum();
    const tag = this.tag(forum, status);
    const norm = (s: string) => s.trim().toLowerCase();
    const { posts } = await this.listPosts({ includeArchived: true, limit: Infinity });
    const same = posts.find((p) => norm(p.title) === norm(name));
    if (same) throw new Error(`A post with that title already exists: ${same.post_id}`);
    const t = await this.call<Channel>("POST", `/channels/${forum.id}/threads`, {
      name, applied_tags: [tag.id], message: { content: text, allowed_mentions: { parse: [] } },
    });
    return { post_id: t.id, title: t.name, tags: [tag.name] };
  }

  async reply(id: string, text: string, o: { replyTo?: string; mention?: string[]; mentionNames?: string[] }) {
    if (!text.trim()) throw new Error("message is empty.");
    const t = await this.post(id);
    if (t.thread_metadata?.locked) throw new Error("This post is locked.");
    if (o.replyTo && !isId(o.replyTo)) throw new Error("reply_to must be a Discord ID.");
    const named = applyMembers(text, o.mentionNames ?? [], this.cfg.members ?? new Map());
    const users = [...new Set([...(o.mention ?? []), ...named.ids])];
    if (users.length > 20) throw new Error("At most 20 people can be mentioned.");
    if (!users.every(isId)) throw new Error("mention_user_ids must be Discord IDs.");
    const parts = split(named.text);
    if (parts.length > 10) throw new Error("Message is too long (over 10 parts).");
    const sent: string[] = [];
    for (const [i, content] of parts.entries()) {
      try {
        const m = await this.call<Message>("POST", `/channels/${id}/messages`, {
          content,
          // Only people named explicitly are notified; @everyone, roles and stray mentions are not.
          allowed_mentions: { parse: [], users, replied_user: false },
          nonce: randomBytes(12).toString("hex"), enforce_nonce: true,
          ...(i === 0 && o.replyTo ? { message_reference: { message_id: o.replyTo } } : {}),
        });
        sent.push(m.id);
      } catch (e) {
        if (!sent.length) throw e;
        throw new Error(`Sent ${sent.length} of ${parts.length} parts (${sent.join(", ")}), then failed: ${(e as Error).message}`);
      }
    }
    return { sent_message_ids: sent };
  }

  async edit(id: string, messageId: string, text: string) {
    if (!isId(messageId)) throw new Error("message_id must be a Discord ID.");
    if (!text.trim() || text.length > MAX) throw new Error(`message must be 1 to ${MAX} characters.`);
    await this.post(id);
    const m = await this.call<Message>("GET", `/channels/${id}/messages/${messageId}`);
    if (m.author.id !== (await this.myId())) throw new Error("Only the bot's own messages can be edited.");
    await this.call("PATCH", `/channels/${id}/messages/${messageId}`, { content: text, allowed_mentions: { parse: [] } });
    return { edited_message_id: messageId };
  }

  /** Adds the bot's own reaction. Repeating it changes nothing. */
  async react(id: string, messageId: string) {
    if (!isId(messageId)) throw new Error("message_id must be a Discord ID.");
    await this.post(id);
    await this.call("PUT", `/channels/${id}/messages/${messageId}/reactions/${encodeURIComponent(DONE_EMOJI)}/@me`);
    return { message_id: messageId, emoji: DONE_EMOJI };
  }

  async setTag(id: string, name: string) {
    const t = await this.post(id);
    const forum = await this.forum();
    if (!this.cfg.statusTags.includes(name)) throw new Error(`Status must be one of: ${this.cfg.statusTags.join(", ")}`);
    const target = this.tag(forum, name);
    const status = new Set((forum.available_tags ?? []).filter((x) => this.cfg.statusTags.includes(x.name)).map((x) => x.id));
    const tags = [...(t.applied_tags ?? []).filter((x) => !status.has(x)), target.id];
    if (tags.length > 5) throw new Error("A post can have at most 5 tags.");
    if (t.thread_metadata?.archived) await this.call("PATCH", `/channels/${id}`, { archived: false });
    await this.call("PATCH", `/channels/${id}`, { applied_tags: tags });
    const names = new Map((forum.available_tags ?? []).map((x) => [x.id, x.name]));
    return { post_id: id, tags: tags.map((x) => names.get(x) ?? x) };
  }

  private tag(forum: Channel, name: string): Tag {
    const t = forum.available_tags?.find((x) => x.name === name);
    if (!t) throw new Error(`The forum has no tag "${name}". Tags: ${(forum.available_tags ?? []).map((x) => x.name).join(", ") || "none"}`);
    return t;
  }
}
