import assert from "node:assert/strict";
import { test } from "node:test";
import { shownText } from "./view-parts.ts";

test("shownText counts a whole list and never passes a capped list off as all of it", () => {
  assert.equal(shownText(1, 1, "lead"), "1 lead");
  assert.equal(shownText(9, 9, "lead"), "9 leads");
  assert.equal(shownText(0, 0, "contact"), "0 contacts");
  assert.equal(shownText(200, 1500, "contact"), "the first 200 of 1,500 contacts");
  assert.equal(shownText(200, 240, "person", "people"), "the first 200 of 240 people");
});
