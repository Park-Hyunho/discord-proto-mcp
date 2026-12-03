import test from "node:test";
import assert from "node:assert/strict";
import { applyMembers, parseMembers } from "../src/members.js";

// Made-up IDs only.
const A = "100000000000000101", B = "100000000000000102";
const members = parseMembers(` 가람:${A}, @가람빛 : ${B} ,`);

test("member list is parsed, and bad entries are refused without showing them", () => {
  assert.deepEqual([...members], [["가람", A], ["가람빛", B]]);
  assert.equal(parseMembers("").size, 0);
  for (const bad of [A, "가람:12345", `:${A}`, `가람:${A},가람:${B}`])
    assert.throws(() => parseMembers(bad), (e: Error) => /DISCORD_MEMBERS entry/.test(e.message) && !e.message.includes(A) && !e.message.includes("12345"));
});

test("@name becomes a mention only for requested members", () => {
  assert.deepEqual(applyMembers("@가람님, @가람빛 확인", ["가람"], members), { text: `<@${A}>님, @가람빛 확인`, ids: [A] });
  assert.equal(applyMembers("@가람빛님", ["@가람빛"], members).text, `<@${B}>님`);
  assert.deepEqual(applyMembers("@가람 안녕", [], members), { text: "@가람 안녕", ids: [] });
  assert.equal(applyMembers("a@가람 x", ["가람"], members).text, `<@${A}> a@가람 x`);
});

test("members not written in the text are put in front, once", () => {
  assert.deepEqual(applyMembers("확인 부탁", ["가람", "가람", "가람빛"], members), { text: `<@${A}> <@${B}> 확인 부탁`, ids: [A, B] });
  assert.equal(applyMembers("```\nx\n```", ["가람"], members).text, `<@${A}>\n\`\`\`\nx\n\`\`\``);
});

test("unknown names are refused and the names, not IDs, are listed", () => {
  assert.throws(() => applyMembers("x", ["없음"], members), (e: Error) => /가람, 가람빛/.test(e.message) && !e.message.includes(A));
  assert.throws(() => applyMembers("x", ["constructor"], members), /No member/);
});
