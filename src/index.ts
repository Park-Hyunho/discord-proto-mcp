#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Forum, isId } from "./discord.js";
import { parseMembers, type Members } from "./members.js";
import { Inbox } from "./inbox.js";
import { createServer } from "./server.js";

// Optional .env next to package.json. Variables that are already set win.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const token = process.env.DISCORD_BOT_TOKEN?.trim() ?? "";
const forumId = process.env.DISCORD_FORUM_ID?.trim() ?? "";
const statusTags = (process.env.DISCORD_STATUS_TAGS || "기획,질문 중,제작 중,플레이 가능,판정 완료").split(",").map((s) => s.trim()).filter(Boolean);

if (!token || !isId(forumId)) {
  console.error("Set DISCORD_BOT_TOKEN and DISCORD_FORUM_ID (a forum channel ID).");
  process.exit(1);
}
let members: Members;
try {
  members = parseMembers(process.env.DISCORD_MEMBERS ?? "");
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const forum = new Forum({ token, forumId, statusTags, members });
// Not in the repository: one record per forum, so switching forums does not mix them.
const record = process.env.DISCORD_STATE_FILE?.trim() || fileURLToPath(new URL(`../../.state/handled-${forumId}.json`, import.meta.url));
await createServer(forum, { statusTags, members }, new Inbox(forum, record)).connect(new StdioServerTransport());
