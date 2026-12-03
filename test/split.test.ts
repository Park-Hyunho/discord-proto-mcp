import test from "node:test";
import assert from "node:assert/strict";
import { split } from "../src/split.js";

test("short text stays whole", () => assert.deepEqual(split("안녕"), ["안녕"]));

test("long text splits at lines with nothing lost", () => {
  const lines = Array.from({ length: 300 }, (_, i) => `${i}번 줄 내용입니다`);
  const parts = split(lines.join("\n"));
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 2000));
  assert.equal(parts.join("\n"), lines.join("\n"));
});

test("one huge line without spaces, surrogate pairs kept", () => {
  const text = "a" + "😀".repeat(3000);
  const parts = split(text);
  assert.ok(parts.every((p) => p.length <= 2000 && p.isWellFormed()));
  assert.equal(parts.join(""), text);
});

test("code fences are closed and reopened", () => {
  const text = "앞\n```js\n" + "const x = 1;\n".repeat(400) + "```\n뒤";
  const parts = split(text);
  assert.ok(parts.length > 2);
  for (const p of parts) {
    assert.ok(p.length <= 2000);
    assert.equal((p.match(/^```/gm) ?? []).length % 2, 0);
  }
  assert.equal(parts.join("\n").match(/const x/g)?.length, 400);
});

test("long line inside a fence", () => {
  const parts = split("```\n" + "x".repeat(5000) + "\n```");
  assert.ok(parts.every((p) => p.length <= 2000 && (p.match(/^```/gm) ?? []).length === 2));
  assert.equal(parts.join("").match(/x/g)?.length, 5000);
});
