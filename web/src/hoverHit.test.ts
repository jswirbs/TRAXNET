import assert from "node:assert/strict";
import { test } from "node:test";
import { hitContains, type NodeHit } from "./hoverHit";

const gap = 4;
const size = 22;
const half = 22.75;

function image(hovered: boolean): NodeHit {
  return {
    half: hovered ? half : 12,
    square: hovered,
    floor: 12,
    buttons: hovered ? { gap, size, expand: true } : null,
  };
}

test("the sliver beside either button is outside the hovered image", () => {
  const hit = image(true);
  assert.equal(hitContains(-(half + gap / 2), -(size / 2 + 1), hit), false);
  assert.equal(hitContains(size / 2 + 1, half + gap / 2, hit), false);
  // The same points are not a resting hit, so leaving them cannot start the hover again.
  const rest = image(false);
  assert.equal(hitContains(-(half + gap / 2), -(size / 2 + 1), rest), false);
  assert.equal(hitContains(size / 2 + 1, half + gap / 2, rest), false);
});

test("the square, its corners, and the buttons are a hovered hit", () => {
  const hit = image(true);
  assert.equal(hitContains(0, 0, hit), true);
  assert.equal(hitContains(half, half, hit), true);
  assert.equal(hitContains(-(half + gap + size / 2), 0, hit), true);
  assert.equal(hitContains(0, half + gap + size / 2, hit), true);
  assert.equal(hitContains(-(half + gap / 2), 0, hit), true);
});

test("hovering only adds area, so the pointer that entered cannot fall outside", () => {
  const rest = image(false);
  const hovered = image(true);
  for (let y = -30; y <= 30; y += 1) {
    for (let x = -30; x <= 30; x += 1) {
      if (!hitContains(x, y, rest)) continue;
      assert.equal(hitContains(x, y, hovered), true, `${x},${y}`);
    }
  }
});

test("past the square, above its middle, is not a hit before or after hover", () => {
  const above = -(half + 4);
  assert.equal(hitContains(0, above, image(false)), false);
  assert.equal(hitContains(0, above, image(true)), false);
});

// The old picture hit was the square's circumcircle. Its bulge sits beside the
// buttons, outside the square and outside the strips. That point must settle
// cleared, and every other point must settle without flipping back.
test("hover settles without flipping", () => {
  const cases: NodeHit[][] = [
    [image(false), image(true)],
    [
      { half: 16, square: false, floor: 12, buttons: null },
      image(true),
    ],
    [
      { half: 20, square: true, floor: 12, buttons: null },
      { half: 22.75, square: true, floor: 12, buttons: { gap, size, expand: true } },
    ],
    [
      { half: 10, square: false, floor: 12, buttons: null },
      { half: 10, square: true, floor: 12, buttons: { gap, size: 11, expand: true } },
    ],
  ];
  for (const [rest, hovered] of cases) {
    for (let y = -40; y <= 40; y += 1) {
      for (let x = -40; x <= 40; x += 1) {
        let on = false;
        let settled = false;
        for (let step = 0; step < 4; step += 1) {
          const next = hitContains(x, y, on ? hovered! : rest!);
          if (next === on) {
            settled = true;
            break;
          }
          on = next;
        }
        assert.equal(settled, true, `${x},${y}`);
      }
    }
  }
});
