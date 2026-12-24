import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SPEED_BONUS, RIGHT, scoreAnswer, WRONG } from "../server/scoring.ts";

test("right and wrong picks", () => {
  assert.equal(scoreAnswer(["a"], ["a"], null), RIGHT);
  assert.equal(scoreAnswer(["a"], ["b"], 0), 0);
  assert.equal(scoreAnswer(["a"], [], null), 0);
  assert.equal(scoreAnswer(["a", "b"], ["a", "b"], null), 2 * RIGHT);
  assert.equal(scoreAnswer(["a", "b"], ["a"], null), RIGHT);
  assert.equal(scoreAnswer(["a", "b"], ["a", "b", "c"], null), 2 * RIGHT - WRONG);
});

test("the speed bonus shrinks with time and needs a perfect, locked answer", () => {
  assert.equal(scoreAnswer(["a"], ["a"], 0), RIGHT + MAX_SPEED_BONUS);
  assert.equal(scoreAnswer(["a"], ["a"], 0.5), RIGHT + MAX_SPEED_BONUS / 2);
  assert.equal(scoreAnswer(["a"], ["a"], 1), RIGHT);
  assert.equal(scoreAnswer(["a"], ["a"], 1.01), RIGHT);
  assert.equal(scoreAnswer(["a"], ["a"], -0.01), RIGHT + MAX_SPEED_BONUS);
  assert.equal(scoreAnswer(["a", "b"], ["a"], 0), RIGHT);
  assert.equal(scoreAnswer(["a"], ["a", "b"], 0), RIGHT - WRONG);
});

test("never negative", () => {
  assert.equal(scoreAnswer(["a"], ["b", "c", "d", "e"], 0), 0);
  assert.equal(scoreAnswer([], ["a"], 0), 0);
});

test("tapping everyone earns less than an unsure guess when one person owns the song", () => {
  for (let n = 2; n <= 12; n++) {
    const everyone = Array.from({ length: n }, (_, i) => `p${i}`);
    const oneAtRandom = everyone.reduce((sum, p) => sum + scoreAnswer(["p0"], [p], null), 0) / n;
    assert.ok(scoreAnswer(["p0"], everyone, 0) < oneAtRandom, `${n} players`);
  }
});
