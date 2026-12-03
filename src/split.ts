export const MAX = 2000;
const FENCE = /^\s*```(.*)$/;

/** Split text into Discord-sized parts, preferring line breaks and keeping code fences closed in every part. */
export function split(text: string, max = MAX): string[] {
  if (text.length <= max) return [text];
  const room = max - 4; // room for a closing "\n```"
  const parts: string[] = [];
  let buf = "";
  let fence: string | null = null; // opening line of the fence we are inside
  const flush = () => {
    if (buf.trim() && buf !== fence) parts.push(fence !== null ? buf + "\n```" : buf);
    buf = fence ?? "";
  };
  for (const line of text.split("\n")) {
    const m = FENCE.exec(line);
    let rest = line;
    for (;;) {
      const glue = buf ? "\n" : "";
      if (buf.length + glue.length + rest.length <= room) { buf += glue + rest; break; }
      if (buf && buf !== fence) { flush(); continue; }
      const space = room - buf.length - glue.length;
      let cut = rest.lastIndexOf(" ", space);
      if (cut <= 0) cut = space;
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut--; // never cut a surrogate pair
      buf += glue + rest.slice(0, cut);
      rest = rest.slice(cut).replace(/^ /, "");
      flush();
    }
    if (m) fence = fence === null ? (line.length <= 100 ? line : "```") : null;
  }
  if (buf.trim() && buf !== fence) parts.push(buf);
  return parts;
}
