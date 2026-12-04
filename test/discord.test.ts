import test from "node:test";
import assert from "node:assert/strict";
import { Forum } from "../src/discord.js";

// Made-up IDs only.
const F = "100000000000000001", G = "100000000000000002", P = "100000000000000010", OTHER = "100000000000000011";
const ME = "100000000000000003", U = "100000000000000004";
const cfg = { token: "dummy-token", forumId: F, statusTags: ["기획", "제작 중"], members: new Map([["가람", "100000000000000101"]]) };
type Call = { method: string; path: string; body: any };

function setup(over: Record<string, (c: Call, n: number) => [number, unknown] | Error> = {}) {
  const calls: Call[] = [];
  const base: Record<string, (c: Call, n: number) => [number, unknown] | Error> = {
    [`GET /channels/${F}`]: () => [200, { id: F, type: 15, name: "f", guild_id: G, available_tags: [{ id: "1", name: "기획" }, { id: "2", name: "제작 중" }, { id: "3", name: "공포" }] }],
    [`GET /channels/${P}`]: () => [200, { id: P, type: 11, name: "게임", guild_id: G, parent_id: F, applied_tags: ["1", "3"] }],
    [`GET /channels/${OTHER}`]: () => [200, { id: OTHER, type: 11, name: "x", guild_id: G, parent_id: "100000000000000099" }],
    "GET /users/@me": () => [200, { id: ME }],
    [`PATCH /channels/${P}`]: () => [200, {}],
    [`POST /channels/${P}/messages`]: (_c, n) => [200, { id: `20000000000000000${n}` }],
    ...over,
  };
  const count = new Map<string, number>();
  const http = (async (url: string, o: any) => {
    const u = new URL(url);
    assert.equal(u.origin, "https://discord.com");
    const c = { method: o.method, path: u.pathname.replace("/api/v10", "") + u.search, body: o.body && JSON.parse(o.body) };
    calls.push(c);
    const key = `${c.method} ${u.pathname.replace("/api/v10", "")}`;
    const n = (count.get(key) ?? 0) + 1; count.set(key, n);
    const r = base[key]?.(c, n) ?? [404, { message: "Unknown" }];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r[1]), { status: r[0] });
  }) as unknown as typeof fetch;
  return { forum: new Forum(cfg, http, async () => {}), calls, writes: () => calls.filter((c) => c.method !== "GET") };
}
const msg = (id: string, author = U) => ({ id, content: "c" + id, timestamp: "t", edited_timestamp: null, author: { id: author, username: "u" }, attachments: [] });

test("posts outside the forum are refused for every operation", async () => {
  const { forum, writes } = setup();
  for (const f of [() => forum.readPost(OTHER, {}), () => forum.reply(OTHER, "x", {}), () => forum.edit(OTHER, P, "x"), () => forum.setTag(OTHER, "기획"), () => forum.reply(F, "x", {})])
    await assert.rejects(f, /not in the configured forum/);
  assert.equal(writes().length, 0);
});

test("IDs cannot alter the request path", async () => {
  const { forum, calls } = setup();
  await assert.rejects(forum.readPost("../users/@me", {}), /must be a Discord ID/);
  await assert.rejects(forum.edit(P, "1/../../x", "x"), /must be a Discord ID/);
  await assert.rejects(forum.readPost(P, { afterId: "1&limit=1" }), /must be a Discord ID/);
  assert.ok(!calls.some((c) => c.path.includes("..")));
});

test("nobody is notified unless named", async () => {
  const { forum, writes } = setup();
  await forum.reply(P, "@everyone <@100000000000000005>", {});
  await forum.reply(P, `<@${U}>`, { mention: [U], replyTo: P });
  assert.deepEqual(writes()[0].body.allowed_mentions, { parse: [], users: [], replied_user: false });
  assert.deepEqual(writes()[1].body.allowed_mentions.users, [U]);
  assert.equal(writes()[1].body.message_reference.message_id, P);
});

test("members can be mentioned by name, together with IDs", async () => {
  const { forum, writes } = setup();
  await forum.reply(P, `@가람 <@${U}>`, { mention: [U], mentionNames: ["가람"] });
  assert.equal(writes()[0].body.content, `<@100000000000000101> <@${U}>`);
  assert.deepEqual(writes()[0].body.allowed_mentions, { parse: [], users: [U, "100000000000000101"], replied_user: false });
  await assert.rejects(forum.reply(P, "x", { mentionNames: ["없음"] }), /No member named/);
  assert.equal(writes().length, 1);
});

test("long replies are split and a partial failure says what was sent", async () => {
  const ok = setup();
  assert.equal((await ok.forum.reply(P, "가 ".repeat(1500), {})).sent_message_ids.length, 2);
  const bad = setup({ [`POST /channels/${P}/messages`]: (_c, n) => (n === 1 ? [200, { id: "200000000000000001" }] : [403, { message: "Missing Access" }]) });
  await assert.rejects(bad.forum.reply(P, "가 ".repeat(1500), {}), /Sent 1 of 2 parts \(200000000000000001\)/);
});

test("rate limits are waited out; a lost write is not repeated; reads are retried", async () => {
  const a = setup({ [`POST /channels/${P}/messages`]: (_c, n) => (n === 1 ? [429, { retry_after: 0.1 }] : [200, { id: "200000000000000001" }]) });
  await a.forum.reply(P, "x", {});
  assert.equal(a.writes().length, 2);
  const b = setup({ [`POST /channels/${P}/messages`]: () => new Error("reset dummy-token") });
  await assert.rejects(b.forum.reply(P, "x", {}), (e: Error) => /may have gone through/.test(e.message) && !e.message.includes("dummy-token"));
  assert.equal(b.writes().length, 1);
  const c = setup({ [`GET /channels/${F}`]: (_c, n) => (n === 1 ? new Error("reset") : [200, { id: F, type: 0, guild_id: G }]) });
  await assert.rejects(c.forum.listPosts({}), /not a forum channel/);
});

test("only the bot's own messages can be edited", async () => {
  const M = "300000000000000001";
  const theirs = setup({ [`GET /channels/${P}/messages/${M}`]: () => [200, msg(M)] });
  await assert.rejects(theirs.forum.edit(P, M, "x"), /own messages/);
  assert.equal(theirs.writes().length, 0);
  const mine = setup({ [`GET /channels/${P}/messages/${M}`]: () => [200, msg(M, ME)], [`PATCH /channels/${P}/messages/${M}`]: () => [200, {}] });
  await mine.forum.edit(P, M, "new");
  assert.equal(mine.writes()[0].body.content, "new");
});

test("status tag replaces the old status and keeps other tags", async () => {
  const { forum, writes } = setup();
  assert.deepEqual((await forum.setTag(P, "제작 중")).tags, ["공포", "제작 중"]);
  assert.deepEqual(writes()[0].body, { applied_tags: ["3", "2"] });
  await assert.rejects(forum.setTag(P, "공포"), /Status must be one of/);
});

test("archived posts are reopened before tagging", async () => {
  const { forum, writes } = setup({ [`GET /channels/${P}`]: () => [200, { id: P, type: 11, parent_id: F, applied_tags: [], thread_metadata: { archived: true } }] });
  await forum.setTag(P, "기획");
  assert.deepEqual(writes().map((w) => w.body), [{ archived: false }, { applied_tags: ["1"] }]);
});

test("read_post pages oldest first and includes the opening post", async () => {
  const all = Array.from({ length: 150 }, (_, i) => msg((BigInt(P) + BigInt(i)).toString()));
  const { forum } = setup({
    [`GET /channels/${P}/messages`]: (c) => {
      const after = BigInt(new URLSearchParams(c.path.split("?")[1]).get("after")!);
      return [200, all.filter((m) => BigInt(m.id) > after).slice(0, 100).reverse()];
    },
  });
  const a = await forum.readPost(P, {});
  assert.equal(a.messages.length, 100);
  assert.ok(a.messages[0].is_opening_post && a.has_more);
  const b = await forum.readPost(P, { afterId: a.next_after_message_id });
  assert.equal(b.messages.length, 50);
  assert.ok(!b.has_more);
  assert.equal((await forum.readPost(P, { limit: 150 })).has_more, false);
});

test("list_posts keeps to the forum, filters by tag and time, and pages archives", async () => {
  const t = (id: string, parent: string, tag: string) => ({ id, name: id, parent_id: parent, applied_tags: [tag], last_message_id: id, thread_metadata: { archived: false, archive_timestamp: "2026-01-01T00:00:00Z" } });
  const { forum, calls } = setup({
    [`GET /guilds/${G}/threads/active`]: () => [200, { threads: [t(P, F, "1"), t(OTHER, "100000000000000099", "1"), t("900000000000000000", F, "3")] }],
    [`GET /channels/${F}/threads/archived/public`]: (_c, n) => [200, { threads: [t(`10000000000000002${n}`, F, "1")], has_more: n === 1 }],
  });
  assert.equal((await forum.listPosts({})).total, 2);
  assert.equal((await forum.listPosts({ tag: "기획" })).total, 1);
  assert.equal((await forum.listPosts({ includeArchived: true })).total, 4);
  assert.ok(calls.some((c) => c.path.includes("&before=2026-01-01")));
  assert.equal((await forum.listPosts({ updatedAfter: "2020-01-01T00:00:00Z" })).total, 1);
  await assert.rejects(forum.listPosts({ updatedAfter: "어제" }), /ISO/);
});

test("read_post returns attachment name, type, size and link", async () => {
  const URL_A = "https://cdn.discordapp.com/attachments/100000000000000010/100000000000000020/a.png?ex=1&hm=2";
  const { forum } = setup({
    [`GET /channels/${P}/messages`]: () => [200, [
      { ...msg(P), attachments: [
        { id: "100000000000000020", filename: "a.png", content_type: "image/png", size: 1234, url: URL_A, proxy_url: "https://media.discordapp.net/x" },
        { id: "100000000000000021", filename: "memo", size: 5, url: "https://cdn.discordapp.com/memo" },
      ] },
      msg((BigInt(P) + 1n).toString()),
    ]],
  });
  const { messages } = await forum.readPost(P, {});
  assert.deepEqual(messages[0].attachments, [
    { filename: "a.png", type: "image/png", size: 1234, url: URL_A },
    { filename: "memo", type: undefined, size: 5, url: "https://cdn.discordapp.com/memo" },
  ]);
  assert.deepEqual(messages[1].attachments, []);
});

test("a new post goes to the forum only, notifies nobody and refuses a repeated title", async () => {
  const over = {
    [`GET /guilds/${G}/threads/active`]: () => [200, { threads: [{ id: P, type: 11, name: "게임", guild_id: G, parent_id: F }] }] as [number, unknown],
    [`GET /channels/${F}/threads/archived/public`]: () => [200, { threads: [], has_more: false }] as [number, unknown],
    [`POST /channels/${F}/threads`]: (c: Call) => [200, { id: OTHER, type: 11, name: c.body.name }] as [number, unknown],
  };
  const { forum, writes } = setup(over);
  assert.deepEqual(await forum.createPost(" 새 게임 ", "@everyone", "기획"), { post_id: OTHER, title: "새 게임", tags: ["기획"] });
  assert.deepEqual(writes()[0].body, { name: "새 게임", applied_tags: ["1"], message: { content: "@everyone", allowed_mentions: { parse: [] } } });
  await assert.rejects(forum.createPost("게임", "x", "기획"), new RegExp(`already exists: ${P}`));
  await assert.rejects(forum.createPost("a", "x", "공포"), /Status must be/);
  await assert.rejects(forum.createPost("a", "가".repeat(2001), "기획"), /2000/);
  assert.equal(writes().length, 1);
  const lost = setup({ ...over, [`POST /channels/${F}/threads`]: () => new Error("reset") });
  await assert.rejects(lost.forum.createPost("a", "x", "기획"), /may have gone through/);
  assert.equal(lost.writes().length, 1);
});

test("the applied reaction is the fixed emoji on a message of this forum", async () => {
  const M = "200000000000000009", path = `/channels/${P}/messages/${M}/reactions/%E2%9C%85/@me`;
  const { forum, writes } = setup({ [`PUT ${path}`]: () => [200, {}] });
  await forum.react(P, M);
  assert.deepEqual(writes().map((c) => [c.method, c.path, c.body]), [["PUT", path, undefined]]);
  await assert.rejects(forum.react(OTHER, M), /not in the configured forum/);
  await assert.rejects(forum.react(P, "1/../x"), /must be a Discord ID/);
  assert.equal(writes().length, 1);
});
