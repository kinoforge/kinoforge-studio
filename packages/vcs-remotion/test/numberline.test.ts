import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardFit } from "../src/animated/explainer/fit.tsx";
import { NumberLineView } from "../src/animated/explainer/pieces/charts.tsx";
import type { PieceOf } from "../src/animated/explainer/spec.ts";
import { FitText } from "../src/animated/shared/fit-text.ts";
import { BoardThemes } from "../src/animated/shared/theme.ts";

const piece: PieceOf<"numberline"> = {
  type: "numberline",
  from: 0,
  to: 1000,
  marks: [
    { at: 100, label: "instant" },
    { at: 300, label: "sluggish" },
    { at: 1000, label: "users leave" },
  ],
};

function boxes(markup: string) {
  const out: { text: string; y: number; left: number; right: number; size: number }[] = [];
  const groups = markup.split("<g");
  for (const group of groups) {
    const shift = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(group);
    const dx = shift ? Number(shift[1]) : 0;
    const dy = shift ? Number(shift[2]) : 0;
    for (const m of group.matchAll(/<text([^>]*)>([^<]*)<\/text>/g)) {
      const attr = (name: string) => Number(new RegExp(`${name}="([-\\d.]+)"`).exec(m[1])?.[1] ?? 0);
      const size = attr("font-size");
      const x = attr("x") + dx;
      const half = FitText.width(m[2], size) / 2;
      out.push({ text: m[2], y: attr("y") + dy, left: x - half, right: x + half, size });
    }
  }
  return out;
}

test("number line labels stay apart and inside the card", () => {
  const w = 1060;
  const h = 360;
  const markup = renderToStaticMarkup(
    createElement(NumberLineView, { piece, w, h, t: 20, span: 6, palette: BoardThemes.of("paper") }),
  );
  const shown = boxes(markup);
  assert.deepEqual(
    piece.marks.map((mark) => shown.some((box) => box.text === mark.label)),
    [true, true, true],
  );
  for (const box of shown) {
    assert.ok(box.left >= 0 && box.right <= w, `${box.text} leaves the card`);
  }
  for (const [i, a] of shown.entries()) {
    for (const b of shown.slice(i + 1)) {
      const rows = Math.abs(a.y - b.y) < Math.max(a.size, b.size);
      assert.ok(!rows || a.right <= b.left || b.right <= a.left, `${a.text} overlaps ${b.text}`);
    }
  }
});

test("the fit check passes this board and names labels too crowded to place", () => {
  const request = (marks: PieceOf<"numberline">["marks"]) => ({
    width: 1280,
    height: 720,
    reserve: "bottom" as const,
    boards: [{ mood: "thinking", beats: [{ cue: "line", piece: { ...piece, marks } }] }],
    check: [0],
  });
  assert.deepEqual(BoardFit.check(request(piece.marks), renderToStaticMarkup), {});
  const crowded = BoardFit.check(
    request([
      { at: 100, label: "first label" },
      { at: 110, label: "second label" },
      { at: 120, label: "third label" },
      { at: 130, label: "fourth label" },
    ]),
    renderToStaticMarkup,
  );
  assert.match(crowded[0]?.join(" ") ?? "", /marks\[3\]\.label: too close/);
});
