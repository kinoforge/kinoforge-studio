import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_ICONS } from "../src/animated/shared/icons/index.ts";
import { WbCamera } from "../src/animated/whiteboard/camera.ts";
import { GlyphInk } from "../src/animated/whiteboard/ink/glyph.ts";
import { PathInk, Polyline } from "../src/animated/whiteboard/ink/path.ts";
import { WbPlanner } from "../src/animated/whiteboard/plan.ts";
import { WhiteboardKit } from "../src/animated/whiteboard/kit.ts";
import { WB_PIECES, type WbFilmInput, wbFilmSchema, wbPieceSchema } from "../src/animated/whiteboard/spec.ts";

const film: WbFilmInput = {
  fps: 60,
  width: 1080,
  height: 1920,
  scenes: [
    {
      seconds: 6,
      words: "a client sends a request to the server".split(" ").map((word, i) => ({ word, start: i * 0.5, end: i * 0.5 + 0.4 })),
      beats: [
        { cue: "client", piece: { type: "title", text: "Retries", kicker: "Why" } },
        { cue: "sends", piece: { type: "draw", items: [{ id: "app", picture: "phone", label: "Client" }] } },
        { cue: "server", piece: { type: "draw", items: [{ id: "api", picture: "server", label: "Server" }] } },
        { cue: "request", piece: { type: "flow", path: ["app", "api"], label: "POST" } },
      ],
    },
    {
      seconds: 5,
      beats: [
        { cue: "list", piece: { type: "list", style: "check", items: ["Same key", "Same answer"] } },
        { cue: "bars", piece: { type: "bars", items: [{ label: "A", value: 3 }, { label: "B", value: 1 }] } },
      ],
    },
  ],
};

test("a circle path measures its circumference", () => {
  const r = 50;
  const length = new Polyline(PathInk.flatten(`M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`)).length;
  assert.ok(Math.abs(length - 2 * Math.PI * r) / (2 * Math.PI * r) < 0.02, String(length));
});

test("a move between subpaths draws nothing", () => {
  assert.equal(new Polyline(PathInk.flatten("M0 0L10 0M100 0L110 0")).length, 20);
});

test("packed arc flags parse", () => {
  const parts = PathInk.flatten("M0 0a5 5 0 0110 0");
  const end = parts[0][parts[0].length - 1];
  assert.ok(Math.abs(end[0] - 10) < 1e-6 && Math.abs(end[1]) < 1e-6, String(end));
});

test("kit icons give strokes", () => {
  const glyph = GlyphInk.icon(Object.values(BOARD_ICONS)[0].icon);
  assert.ok(glyph.parts.length > 0);
  for (const part of glyph.parts) assert.ok(new Polyline(PathInk.flatten(part.d)).length > 0);
});

test("a link to an item not drawn yet is refused", () => {
  const bad = structuredClone(film);
  bad.scenes[0].beats.splice(1, 0, { cue: "x", piece: { type: "link", from: "app", to: "api" } });
  assert.equal(wbFilmSchema.safeParse(bad).success, false);
});

test("the plan draws every beat inside its scene and panel", () => {
  const parsed = wbFilmSchema.parse(film);
  const plan = WbPlanner.plan(parsed);
  assert.equal(plan.seconds, 11 + WbCamera.OUTRO);
  assert.ok(plan.inks.length > 10);
  for (const ink of plan.inks) {
    const panel = plan.panels.find((p) => ink.from >= p.start && ink.from < p.end);
    if (!panel) assert.fail(`ink at ${ink.from} has no scene`);
    assert.ok(ink.to <= panel.end, `ink ends ${ink.to} after its scene ${panel.end}`);
    if (ink.kind === "line")
      for (const [x, y] of ink.path.points) {
        assert.ok(x >= panel.x && x <= panel.x + panel.w, `x ${x} outside panel`);
        assert.ok(y >= panel.y && y <= panel.y + panel.h, `y ${y} outside panel`);
      }
  }
  const second = plan.inks.filter((ink) => ink.from >= plan.panels[1].start);
  assert.ok(Math.min(...second.map((ink) => ink.from)) >= plan.panels[1].start + WbCamera.settle(1) - 1e-9);
});

test("the camera never jumps", () => {
  const plan = WbPlanner.plan(wbFilmSchema.parse(film));
  let last = WbCamera.at(0, plan.panels, 1080, 1920);
  for (let t = 1 / 60; t < plan.seconds; t += 1 / 60) {
    const view = WbCamera.at(t, plan.panels, 1080, 1920);
    assert.ok(Math.hypot(view.cx - last.cx, view.cy - last.cy) < 60, `jump at ${t}`);
    assert.ok(Math.abs(view.zoom - last.zoom) < 0.03, `zoom jump at ${t}`);
    last = view;
  }
});

test("multiply writes the real product and lights one row and column at a time", () => {
  const parsed = wbFilmSchema.parse({
    fps: 60,
    width: 1080,
    height: 1920,
    scenes: [{ seconds: 12, beats: [{ cue: "times", piece: { type: "multiply", a: [[1, 2], [3, 4]], b: [[5, 6], [7, 8]] } }] }],
  });
  const texts = WbPlanner.plan(parsed).inks.flatMap((ink) => (ink.kind === "text" ? ink.lines : []));
  for (const value of ["19", "22", "43", "50", "1×5 + 2×7 = 19"]) assert.ok(texts.includes(value), value);
  const lit = WbPlanner.plan(parsed).inks.filter((ink) => ink.off != null);
  assert.equal(lit.length, 8);
  for (const ink of lit) assert.ok((ink.off as number) >= ink.from);
});

test("multiply refuses shapes that cannot multiply", () => {
  const scene = { seconds: 5, beats: [{ cue: "x", piece: { type: "multiply", a: [[1, 2]], b: [[1, 2]] } }] };
  assert.equal(wbFilmSchema.safeParse({ fps: 60, width: 1080, height: 1920, scenes: [scene] }).success, false);
});

test("the kit describes every piece and checks a film the way the renderer parses it", () => {
  const kit = WhiteboardKit.describe();
  assert.deepEqual(kit.pieces.map((piece) => piece.type).sort(), Object.keys(WB_PIECES).sort());
  for (const piece of kit.pieces) {
    assert.ok(piece.fields.length > 0, piece.type);
    assert.ok(wbPieceSchema.safeParse(piece.example).success, piece.type);
  }
  assert.deepEqual(WhiteboardKit.check(film), []);
  const scene = { seconds: 5, beats: [{ piece: { type: "link", from: "a", to: "b" } }] };
  assert.ok(WhiteboardKit.check({ ...film, scenes: [scene] }).some((problem) => problem.includes("not drawn")));
});

test("a beat with its own voice starts when that voice starts", () => {
  const parsed = wbFilmSchema.parse({
    fps: 60,
    width: 1080,
    height: 1920,
    scenes: [
      { seconds: 4, beats: [{ at: 0.5, voice: "a.mp3", piece: { type: "title", text: "One" } }] },
      { seconds: 8, beats: [{ at: 1, voice: "b.mp3", piece: { type: "write", text: "Two" } }, { at: 4.5, voice: "c.mp3", piece: { type: "formula", text: "x = 3" } }] },
    ],
  });
  const plan = WbPlanner.plan(parsed);
  assert.deepEqual(plan.voices, [{ start: 0.5, end: 4, src: "a.mp3" }, { start: 5, end: 12, src: "b.mp3" }, { start: 8.5, end: 12, src: "c.mp3" }]);
  const firsts = [...new Set(plan.inks.map((ink) => ink.from))].sort((a, b) => a - b);
  for (const at of [0.5, 5, 8.5]) assert.ok(firsts.some((from) => Math.abs(from - at) < 1e-6), String(at));
});

test("a wide scene keeps its title at the top and gives the side pieces the room below", async () => {
  const { SceneLayout } = await import("../src/animated/whiteboard/layout.ts");
  const film = wbFilmSchema.parse({
    fps: 30,
    width: 1920,
    height: 1080,
    scenes: [
      {
        seconds: 20,
        beats: [
          { piece: { type: "title", text: "House prices", kicker: "An example" } },
          { piece: { type: "draw", items: [{ id: "a", label: "House", picture: "home" }] } },
          { piece: { type: "formula", text: "(300 - 250)^2 = 2500" } },
          { piece: { type: "bars", items: [{ label: "Small", value: 4 }, { label: "Big", value: 25 }] } },
          { piece: { type: "list", style: "number", items: ["One", "Two", "Three"] } },
        ],
      },
    ],
  });
  const area = SceneLayout.area(1920, 1080, film.reserve);
  const blocks = SceneLayout.blocks(film.scenes[0], area, false);
  assert.equal(blocks.get(0)?.y, area.y);
  const side = [2, 3, 4].reduce((sum, key) => sum + (blocks.get(key)?.h ?? 0), 0);
  assert.ok(side > area.h * 0.55, `side pieces get ${side} of ${area.h}`);
});

test("a wide scene sets a matrix and a plot side by side under its title", async () => {
  const { SceneLayout } = await import("../src/animated/whiteboard/layout.ts");
  const scene = wbFilmSchema.parse({
    fps: 30,
    width: 1920,
    height: 1080,
    scenes: [
      {
        seconds: 20,
        beats: [
          { piece: { type: "title", text: "Matrix as a move" } },
          { piece: { type: "matrix", cells: [[2, 1], [1, 3]] } },
          { piece: { type: "plot", transform: [[2, 1], [1, 3]] } },
        ],
      },
    ],
  }).scenes[0];
  const area = SceneLayout.area(1920, 1080, "none");
  const wide = SceneLayout.blocks(scene, area, false);
  const [title, matrix, plot] = [0, 1, 2].map((key) => wide.get(key) as { x: number; y: number; w: number; h: number });
  assert.equal(matrix.y, plot.y);
  assert.ok(matrix.y >= title.y + title.h);
  assert.ok(matrix.x + matrix.w <= plot.x && plot.x + plot.w <= area.x + area.w + 0.01);
  assert.ok(plot.h > area.h * 0.6, `plot gets ${plot.h} of ${area.h}`);
  const tall = SceneLayout.blocks(scene, SceneLayout.area(1080, 1920, "none"), true);
  assert.ok((tall.get(2)?.y ?? 0) > (tall.get(1)?.y ?? 0));
});

const plotted = (piece: object) =>
  WbPlanner.plan(
    wbFilmSchema.parse({ fps: 60, width: 1920, height: 1080, scenes: [{ seconds: 14, beats: [{ at: 0.5, piece }] }] }),
  );

test("a plot rolls the ball down its curve to the lowest point and leaves it there", () => {
  const plan = plotted({ type: "plot", x: "weight", y: "loss", curve: { points: [[-3, 9], [-1, 1], [0, 0.2], [1, 1], [3, 9]], label: "loss", roll: true } });
  const ball = plan.inks.find((ink) => ink.kind === "dot");
  assert.ok(ball && ball.kind === "dot");
  const curve = plan.inks.find((ink) => ink.kind === "line" && ink.width > 0 && ink.path.length > 0 && ink.color === "#2457c5");
  assert.ok(curve && curve.kind === "line");
  const lowest = Math.max(...Array.from({ length: 101 }, (_, i) => curve.path.point(i / 100)[1]));
  const [, endY] = ball.path.point(1);
  assert.ok(Math.abs(endY + ball.r - lowest) < 2, `ball ends at ${endY + ball.r}, curve bottom ${lowest}`);
  const rest = plan.inks.filter((ink) => ink.kind === "fill" && ink.from >= ball.to - 1e-6);
  assert.equal(rest.length, 1);
  const texts = plan.inks.flatMap((ink) => (ink.kind === "text" ? ink.lines : []));
  for (const word of ["weight", "loss"]) assert.ok(texts.includes(word), word);
});

test("a transform bends the grid inside the plot and names where i and j land", () => {
  const plan = plotted({ type: "plot", transform: [[2, 1], [1, 3]] });
  const texts = plan.inks.flatMap((ink) => (ink.kind === "text" ? ink.lines : []));
  for (const label of ["i", "j", "(2, 1)", "(1, 3)"]) assert.ok(texts.includes(label), label);
  assert.ok(plan.inks.every((ink) => ink.kind !== "text" || ink.halo), "every plot label sits on a board halo");
  const grid = plan.inks.find((ink) => ink.kind === "line" && ink.color === "#2457c5");
  assert.ok(grid && grid.kind === "line");
  const faint = plan.inks.find((ink) => ink.kind === "line" && ink.color === "#bfe0ff");
  assert.ok(faint && faint.kind === "line");
  const edge = Array.from({ length: 2001 }, (_, i) => faint.path.point(i / 2000));
  const xs = edge.map(([x]) => x);
  const ys = edge.map(([, y]) => y);
  const [lx, hx, ly, hy] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let i = 0; i <= 50; i++) {
    const [x, y] = grid.path.point(i / 50);
    assert.ok(x >= lx - 2 && x <= hx + 2 && y >= ly - 2 && y <= hy + 2, `grid point ${x},${y} outside`);
  }
});

test("plot labels never sit on each other and a curve keeps its own scale beside vectors", () => {
  const steps = [[-3, 9], [-2, 4.2], [-1, 1.8], [0, 0.6], [1, 0.2]];
  const plan = plotted({
    type: "plot",
    curve: { points: [...steps, [2, 0.6], [3, 1.8]] },
    vectors: steps.slice(1).map((to, i) => ({ from: steps[i], to, label: `step ${i + 1}` })),
  });
  const labels = plan.inks.filter((ink) => ink.kind === "text" && ink.lines[0].length <= 6);
  assert.ok(labels.filter((ink) => ink.kind === "text" && ink.lines[0].startsWith("step")).length === 4);
  const boxes = labels.map((ink) => (ink.kind === "text" ? { x: ink.x - ink.widths[0] / 2, y: ink.y, w: ink.widths[0], h: ink.size * 1.18 } : null)!);
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b) => assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h, "labels overlap")),
  );
  assert.ok(!plan.inks.some((ink) => ink.kind === "line" && ink.color === "#bfe0ff"), "a curve with vectors draws no square grid");
});

test("a link from an item to itself draws nothing", () => {
  const plan = WbPlanner.plan(
    wbFilmSchema.parse({
      fps: 30,
      width: 1920,
      height: 1080,
      scenes: [{ seconds: 6, beats: [{ piece: { type: "draw", items: [{ id: "a", label: "A", picture: "home" }] } }, { at: 3, piece: { type: "link", from: "a", to: "a", label: "loop" } }] }],
    }),
  );
  assert.ok(!plan.inks.some((ink) => ink.kind === "text" && ink.lines.includes("loop")));
});

test("plot vectors carry their coordinates and an empty plot is refused", () => {
  const plan = plotted({ type: "plot", vectors: [{ to: [3, 2] }, { to: [-1, 2], label: "b" }] });
  const texts = plan.inks.flatMap((ink) => (ink.kind === "text" ? ink.lines : []));
  for (const label of ["(3, 2)", "b"]) assert.ok(texts.includes(label), label);
  assert.equal(wbPieceSchema.safeParse({ type: "plot", x: "time" }).success, false);
});

const wide = (beats: WbFilmInput["scenes"][number]["beats"]) => WbPlanner.plan(wbFilmSchema.parse({ fps: 30, width: 1920, height: 1080, scenes: [{ seconds: 10, beats }] }));
const lines = (plan: ReturnType<typeof WbPlanner.plan>) => plan.inks.filter((ink) => ink.kind === "line");

test("a link between the first and last of a row arcs around the item between them", () => {
  const plan = wide([
    { piece: { type: "draw", items: [{ id: "x", label: "input x", picture: "binary" }, { id: "f", label: "F(x)", picture: "layers" }, { id: "y", label: "output", picture: "check" }] } },
    { at: 3, piece: { type: "flow", path: ["x", "f", "y"] } },
    { at: 6, piece: { type: "link", from: "x", to: "y", label: "shortcut" } },
  ]);
  const shortcut = plan.inks.find((ink) => ink.kind === "text" && ink.lines.includes("shortcut"));
  const middle = plan.inks.find((ink) => ink.kind === "text" && ink.lines.includes("F(x)"));
  assert.ok(shortcut && middle && shortcut.kind === "text" && middle.kind === "text");
  const arc = lines(plan).filter((ink) => ink.from >= 6).map((ink) => ink.path.point(0.5));
  assert.ok(arc.some(([x, y]) => Math.abs(x - middle.x) < 80 && y < middle.y - 200));
});

test("an arrow between items with long labels still points from the first to the second", () => {
  const plan = wide([
    { piece: { type: "draw", items: [{ id: "p", label: "1x1 conv: 256 to 64", picture: "layers" }, { id: "q", label: "3x3 conv: 64", picture: "cube" }, { id: "r", label: "1x1 conv: 64 to 256", picture: "layers" }] } },
    { at: 2, piece: { type: "flow", path: ["p", "q", "r"], label: "bottleneck" } },
    { at: 4, piece: { type: "write", text: "Channels: 256, squeeze to 64, back to 256" } },
    { at: 5, piece: { type: "number", to: 8, label: "deeper than VGG", suffix: "x" } },
    { at: 6, piece: { type: "bars", items: [{ label: "VGG-19", value: 19.6 }, { label: "ResNet-152", value: 11.3 }] } },
  ]);
  const bodies = lines(plan).filter((ink) => ink.from >= 2 && ink.from < 4 && ink.path.length > 60);
  assert.equal(bodies.length, 2);
  for (const body of bodies) assert.ok(body.path.point(1)[0] > body.path.point(0)[0]);
  assert.ok(plan.inks.some((ink) => ink.kind === "text" && ink.lines.includes("bottleneck") && ink.off == null));
});

test("a long title keeps its underline under the words", () => {
  const plan = wide([
    { piece: { type: "title", text: "Thirty five billion stored, three at work", kicker: "Inside Qwen4" } },
    { at: 2, piece: { type: "write", text: "35 billion stored, 3 billion at work" } },
    { at: 3, piece: { type: "number", to: 35, label: "parameters", suffix: "B" } },
    { at: 4, piece: { type: "draw", items: [{ id: "k", label: "Stores", picture: "brain" }] } },
  ]);
  const head = plan.inks.find((ink) => ink.kind === "text" && ink.weight === "bold");
  const line = lines(plan)[0];
  assert.ok(head && head.kind === "text");
  const baseline = head.y + head.size * 0.95;
  for (const share of [0, 0.25, 0.5, 0.75, 1]) assert.ok(line.path.point(share)[1] > baseline);
});

test("bars show their values to two places unless told how many", () => {
  const values = (decimals?: number) =>
    wide([{ piece: { type: "bars", items: [{ label: "kept", value: 0.734 }, { label: "dropped", value: 0.266 }], ...(decimals == null ? {} : { decimals }) } }])
      .inks.flatMap((ink) => (ink.kind === "text" ? ink.lines : []));
  assert.ok(values().includes("0.73") && values().includes("0.27"));
  assert.ok(values(1).includes("0.7") && values(0).includes("1"));
});

test("the kit says what each picture shows", () => {
  const { pictures } = WhiteboardKit.describe();
  assert.match(pictures.cable, /electric/);
  assert.ok(pictures.rod && pictures.rope && pictures.walkway);
});

test("the kit names the pictures no icon draws", () => {
  const items = ["cable", "Ropes", "steel cable", "dragon", "steel cable", "arrow", "Outlet"].map((picture, i) => ({ id: `i${i}`, picture, label: "x" }));
  const scene = { seconds: 5, beats: [{ piece: { type: "draw", items: items.slice(0, 4) } }, { piece: { type: "draw", items: items.slice(4) } }] };
  assert.deepEqual(WhiteboardKit.unmatched({ ...film, scenes: [scene] }), ["steel cable", "dragon"]);
  const dragon = { kind: "icon", label: "Dragon", shape: { box: { w: 24, h: 24 }, parts: [{ d: "M2 2L22 22", stroke: "ink", width: 2 }] } };
  assert.deepEqual(WhiteboardKit.unmatched({ ...film, pictures: { dragon }, scenes: [scene] }), ["steel cable"]);
  assert.deepEqual(WhiteboardKit.unmatched({ scenes: "broken" }), []);
});

test("two charts in a wide scene share a row and keep their room", async () => {
  const { SceneLayout } = await import("../src/animated/whiteboard/layout.ts");
  const scene = wbFilmSchema.parse({
    fps: 30,
    width: 1920,
    height: 1080,
    scenes: [
      {
        seconds: 20,
        beats: [
          { piece: { type: "bars", unit: "%", items: [{ label: "A", value: 50 }, { label: "B", value: 30 }, { label: "C", value: 20 }] } },
          { piece: { type: "bars", unit: "%", items: [{ label: "Q of A", value: 10 }, { label: "Q of B", value: 90 }, { label: "Q of C", value: 80 }] } },
          { piece: { type: "formula", text: "0.5×0.1 + 0.3×0.9 + 0.2×0.8 = 0.48" } },
          { piece: { type: "formula", text: "keep a token only if Q ≥ c = 0.3" } },
        ],
      },
    ],
  }).scenes[0];
  const area = SceneLayout.area(1920, 1080, "none");
  const blocks = SceneLayout.blocks(scene, area, false);
  const [a, b, f, g] = [0, 1, 2, 3].map((key) => blocks.get(key) as { x: number; y: number; w: number; h: number });
  assert.equal(a.y, b.y);
  assert.ok(a.x + a.w <= b.x);
  assert.ok(a.h > area.h * 0.45, `bars get ${a.h} of ${area.h}`);
  assert.ok(f.y >= a.y + a.h && g.y >= f.y + f.h);
});

test("a bar's value sits clear above the bar", () => {
  const plan = wide([{ piece: { type: "bars", unit: "%", items: [{ label: "A", value: 50 }, { label: "B", value: 90 }, { label: "C", value: 80 }] } }]);
  const value = plan.inks.find((ink) => ink.kind === "text" && ink.lines.includes("90%"));
  assert.ok(value && value.kind === "text");
  const bar = lines(plan)[2];
  const barTop = Math.min(...[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((share) => bar.path.point(share)[1]));
  assert.ok(value.y + value.size * 1.2 < barTop, `${value.y + value.size * 1.2} vs ${barTop}`);
});

test("bars draw a named reference line and cross out a removed bar", () => {
  const items = [{ label: "A", value: 10, cross: true }, { label: "B", value: 90 }, { label: "C", value: 80 }];
  const plain = wide([{ piece: { type: "bars", items: items.map(({ cross, ...item }) => item) } }]);
  const marked = wide([{ piece: { type: "bars", items, line: { value: 30, label: "c = 0.3" } } }]);
  const tag = marked.inks.find((ink) => ink.kind === "text" && ink.lines.includes("c = 0.3"));
  assert.ok(tag && tag.kind === "text");
  assert.equal(lines(marked).length, lines(plain).length + 2);
  const dashes = lines(marked).at(-2);
  assert.ok(dashes && dashes.d.split("M").length > 10);
  const ys = [0, 0.5, 1].map((share) => dashes.path.point(share)[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) < 8 && tag.y < ys[0] && tag.y + tag.size > ys[0]);
  assert.ok(tag.x > Math.max(...lines(marked).slice(0, -2).flatMap((ink) => [0, 1].map((share) => ink.path.point(share)[0]))));
  const cross = lines(marked).at(-1);
  const crossTop = Math.min(...[0, 0.25, 0.5, 0.75, 1].map((share) => cross?.path.point(share)[1] ?? 0));
  const removed = marked.inks.find((ink) => ink.kind === "text" && ink.lines.includes("10"));
  assert.ok(removed && removed.kind === "text" && removed.y + removed.size * 1.2 < crossTop);
  assert.ok(wbPieceSchema.safeParse({ type: "bars", items, line: { value: 30, label: "c = 0.3" } }).success);
});
