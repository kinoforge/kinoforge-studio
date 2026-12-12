import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { MusicLoop } from "../src/ffmpeg-driver.ts";

const work = fs.mkdtempSync(path.join(os.tmpdir(), "music-loop-"));
after(() => fs.rmSync(work, { recursive: true, force: true }));

function seconds(file: string): number {
  return Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString(),
  );
}

function track(name: string, length: number): string {
  const file = path.join(work, name);
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `sine=f=440:d=${length}:sample_rate=48000`,
    "-ac",
    "2",
    "-c:a",
    "pcm_s16le",
    file,
  ]);
  return file;
}

test("a track shorter than the film becomes a bed one crossfade shorter, never an empty one", async () => {
  const music = track("short.wav", 32.768);
  const bed = await MusicLoop.bed(music, 523, work);
  assert.notEqual(bed, music);
  assert.ok(Math.abs(seconds(bed) - 30.768) < 0.05, `bed is ${seconds(bed)}s`);
});

test("a track as long as the film is used as it is", async () => {
  const music = track("long.wav", 20);
  assert.equal(await MusicLoop.bed(music, 15, work), music);
});
