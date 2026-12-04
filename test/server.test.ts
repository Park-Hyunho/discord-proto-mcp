import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));

test("starts over stdio and exposes exactly nine tools", async () => {
  const c = new Client({ name: "t", version: "1" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env: { ...process.env as Record<string, string>, DISCORD_BOT_TOKEN: "dummy", DISCORD_FORUM_ID: "100000000000000001", DISCORD_MEMBERS: "가람:100000000000000101" } }));
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["check_updates", "create_post", "edit_message", "list_posts", "mark_applied", "mark_handled", "read_post", "reply_post", "set_post_tag"]);
  const reply = JSON.stringify(tools.find((t) => t.name === "reply_post"));
  assert.ok(reply.includes("가람") && !reply.includes("100000000000000101")); // names only, no IDs
  const r = await c.callTool({ name: "read_post", arguments: { post_id: "bad" } }); // rejected before any request
  assert.ok(r.isError && /must be a Discord ID/.test((r.content as { text: string }[])[0].text));
  await c.close();
});

test("refuses to start without settings", () => {
  const r = spawnSync(process.execPath, [entry], { env: { ...process.env, DISCORD_BOT_TOKEN: " ", DISCORD_FORUM_ID: "x" }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DISCORD_BOT_TOKEN/);
  const m = spawnSync(process.execPath, [entry], { env: { ...process.env, DISCORD_BOT_TOKEN: "dummy", DISCORD_FORUM_ID: "100000000000000001", DISCORD_MEMBERS: "가람:x" }, encoding: "utf8" });
  assert.equal(m.status, 1);
  assert.match(m.stderr, /DISCORD_MEMBERS entry 1/);
});
