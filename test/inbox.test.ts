import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Forum } from "../src/discord.js";
import { Inbox, revOf } from "../src/inbox.js";

const P = "100000000000000010";
const m = (id: string, content: string, mine = false) => ({ message_id: id, is_opening_post: false, mine, author: "u", author_id: "1", at: "t", edited_at: null as string | null, reply_to: undefined, content, attachments: [] as { filename: string; type: string | undefined; size: number; url: string }[] });

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "inbox-")), "s", "handled.json");
  const data = { posts: [P], msgs: [m("1", "a"), m("2", "bot", true), m("3", "b")] };
  const forum = {
    listPosts: async () => ({ posts: data.posts.map((post_id) => ({ post_id, title: "게임" })) }),
    readPost: async (_: string, o: { afterId?: string }) => { // one per page, to cover paging
      const rest = data.msgs.filter((x) => !o.afterId || +x.message_id > +o.afterId);
      return { messages: rest.slice(0, 1), has_more: rest.length > 1, next_after_message_id: rest[0]?.message_id };
    },
  } as unknown as Forum;
  const inbox = new Inbox(forum, file);
  return { inbox, data, file, kinds: async () => ((await inbox.check()).changes as { kind: string; message_id: string }[]).map((c) => c.kind + c.message_id) };
}

test("new comments are listed once handled ones disappear, bot comments never", async () => {
  const { inbox, data, kinds, file } = setup();
  assert.deepEqual(await kinds(), ["new1", "new3"]);
  await inbox.mark(P, "1", revOf(data.msgs[0]), "done", "v0.1.1");
  assert.deepEqual(await kinds(), ["new3"]);
  assert.ok(!fs.readFileSync(file, "utf8").includes('"a"')); // text is not stored
  await assert.rejects(inbox.mark(P, "2", revOf(data.msgs[1]), "accepted", ""), /own message/);
});

test("the bot's own comments can be marked done; they stay out of updates, even when deleted", async () => {
  const { inbox, data, kinds } = setup();
  await inbox.mark(P, "2", revOf(data.msgs[1]), "done", "question answered");
  assert.deepEqual(inbox.skipHandled(P, data.msgs).kept.map((x) => x.message_id), ["1", "3"]);
  data.msgs.splice(1, 1);
  assert.deepEqual(await kinds(), ["new1", "new3"]);
});

test("reading a post skips handled comments unless they changed; unmarked bot and accepted ones stay", async () => {
  const { inbox, data } = setup();
  await inbox.mark(P, "1", revOf(data.msgs[0]), "done", "");
  await inbox.mark(P, "3", revOf(data.msgs[2]), "accepted", "");
  let r = inbox.skipHandled(P, data.msgs);
  assert.deepEqual(r.kept.map((x) => x.message_id), ["2", "3"]);
  assert.equal(r.skipped, 1);
  r = inbox.skipHandled(P, [m("1", "a edited"), ...data.msgs.slice(1)]);
  assert.equal(r.skipped, 0);
});

test("accepted comments stay open until done", async () => {
  const { inbox, data } = setup(), r = revOf(data.msgs[0]);
  await inbox.mark(P, "1", r, "accepted", "");
  assert.equal((await inbox.check()).open.length, 1);
  await inbox.mark(P, "1", r, "done", "");
  assert.equal((await inbox.check()).open.length, 0);
});

test("edits and deletions come back; expired links do not", async () => {
  const { inbox, data, kinds } = setup();
  data.msgs[0].attachments = [{ filename: "a.png", type: undefined, size: 1, url: "u1" }];
  for (const x of [data.msgs[0], data.msgs[2]]) await inbox.mark(P, x.message_id, revOf(x), "done", "");
  data.msgs[0].attachments[0].url = "u2";
  assert.deepEqual(await kinds(), []);
  data.msgs[0].content = "changed";
  data.msgs.pop();
  assert.deepEqual(await kinds(), ["edited1", "deleted3"]);
  await inbox.mark(P, "3", "deleted", "no_action", "");
  assert.deepEqual(await kinds(), ["edited1"]);
});

test("a comment edited after it was read cannot be marked", async () => {
  const { inbox, data, kinds } = setup(), r = revOf(data.msgs[0]);
  data.msgs[0].content = "changed";
  await assert.rejects(inbox.mark(P, "1", r, "done", ""), /changed since/);
  await assert.rejects(inbox.mark(P, "99", "deleted", "done", ""), /No such comment/);
  assert.deepEqual(await kinds(), ["new1", "new3"]);
});

test("a damaged record stops instead of starting over, and missing posts are reported", async () => {
  const { inbox, data, file } = setup();
  await inbox.mark(P, "1", revOf(data.msgs[0]), "done", "");
  data.posts = [];
  assert.deepEqual((await inbox.check()).missing_posts, [P]);
  fs.writeFileSync(file, "{");
  await assert.rejects(inbox.check(), /damaged/);
  assert.equal(fs.readFileSync(file, "utf8"), "{");
});
