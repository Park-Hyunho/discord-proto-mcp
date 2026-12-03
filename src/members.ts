import { isId } from "./discord.js";

export type Members = ReadonlyMap<string, string>;

/** Parse "name:id,name:id". Errors never repeat the value, so IDs do not end up in logs. */
export function parseMembers(text: string): Members {
  const out = new Map<string, string>();
  const entries = text.split(",").map((s) => s.trim()).filter(Boolean);
  for (const [i, entry] of entries.entries()) {
    const at = entry.lastIndexOf(":");
    const name = entry.slice(0, Math.max(at, 0)).trim().replace(/^@/, "");
    const id = entry.slice(at + 1).trim();
    if (!name || !isId(id)) throw new Error(`DISCORD_MEMBERS entry ${i + 1} must be name:user_id.`);
    if (out.has(name)) throw new Error(`DISCORD_MEMBERS entry ${i + 1} repeats a name.`);
    out.set(name, id);
  }
  return out;
}

const escape = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** Turn each "@name" of the requested members into a mention; a requested member not written in the text goes in front. */
export function applyMembers(text: string, names: string[], members: Members): { text: string; ids: string[] } {
  const wanted = [...new Set(names.map((n) => n.trim().replace(/^@/, "")))];
  if (!wanted.length) return { text, ids: [] };
  for (const n of wanted)
    if (!members.has(n)) throw new Error(`No member named "${n}" in DISCORD_MEMBERS. Names: ${[...members.keys()].join(", ") || "none"}`);
  // Longest registered name first, so "@Kim Lee" is never read as "@Kim".
  const all = [...members.keys()].sort((a, b) => b.length - a.length).map(escape).join("|");
  const seen = new Set<string>();
  const body = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_<])@(${all})`, "gu"), (whole, name: string) => {
    if (!wanted.includes(name)) return whole;
    seen.add(name);
    return `<@${members.get(name)}>`;
  });
  const front = wanted.filter((n) => !seen.has(n)).map((n) => `<@${members.get(n)}>`).join(" ");
  const glue = body.trimStart().startsWith("```") ? "\n" : " ";
  return { text: front ? front + glue + body : body, ids: wanted.map((n) => members.get(n)!) };
}
