#!/usr/bin/env node
/**
 * Measures how loud each voice's stored clips are and sets
 * `voices.loudness_gain_db`, the one gain the reader applies to everything
 * that voice says (#998). One gain per voice, not per clip, so a yell stays
 * louder than a whisper. Run it again after a new issue or a changed voice.
 *
 * Each clip is measured with ffmpeg `ebur128` (integrated LUFS and true
 * peak). A voice's gain is the target minus the median of its clips, capped
 * so its loudest clip's true peak stays under the cap. Clips belong to the
 * voice that rendered them (`bubbles.voice_id`); one whose voice is unknown
 * is left out. Joined balloons share a clip, which counts once.
 *
 * Prints the plan and writes nothing unless `--write`, which writes
 * PRODUCTION. Active rows of the protected characters
 * (`PROTECTED_CHARACTER_IDS`) are measured and printed but never written.
 * No paid call: it reads public Storage and runs ffmpeg.
 *
 * Usage: pnpm measure-voice-loudness [--write] [--json <file>]
 *   --json  also saves every clip's measurement and every voice's gain
 */

import { execFile } from "child_process";
import { writeFileSync } from "fs";
import { promisify } from "util";
import pLimit from "p-limit";
import { supabase } from "./lib/supabase.js";
import { audioUrl } from "~/lib/storage";
import { readVoices, setLoudnessGain } from "~/lib/voice-slots/registry";
import { isProtectedVoice } from "~/lib/voice-slots/types";

const TARGET_LUFS = -23;
const TRUE_PEAK_CAP_DBFS = -1;
/** ebur128 reports -70 for a clip too short or too quiet to measure. */
const SILENT_LUFS = -70;

const USAGE = "Usage: pnpm measure-voice-loudness [--write] [--json <file>]";
const run = promisify(execFile);

interface BubbleRow {
  book_id: string;
  issue_id: string;
  page_number: number;
  character_id: string | null;
  emotion: string | null;
  text_with_cues: string | null;
  voice_id: string | null;
  audio_storage_path: string;
}

interface Clip extends BubbleRow {
  lufs: number;
  truePeak: number;
}

function fail(why: string): never {
  console.error(why);
  process.exit(1);
}

/** Strict: an unknown flag fails, so a typo never turns into a write. */
function parseArgs() {
  const argv = process.argv.slice(2);
  const opts = { write: false, json: "" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--write") opts.write = true;
    else if (arg === "--json") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) fail(`--json needs a file\n${USAGE}`);
      opts.json = next;
    } else fail(`unknown argument "${arg}"\n${USAGE}`);
  }
  return opts;
}

/** Every distinct stored clip; PostgREST caps a response at 1,000 rows. */
async function loadClips(): Promise<BubbleRow[]> {
  const pageSize = 1000;
  const clips = new Map<string, BubbleRow>();
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("bubbles")
      .select(
        "book_id, issue_id, page_number, character_id, emotion, text_with_cues, voice_id, audio_storage_path",
      )
      .not("audio_storage_path", "is", null)
      .order("id")
      .range(from, from + pageSize - 1);
    if (error) fail(`reading bubbles: ${error.message}`);
    for (const row of data as BubbleRow[]) {
      clips.set(
        `${row.book_id}/${row.issue_id}/${row.audio_storage_path}`,
        row,
      );
    }
    if (data.length < pageSize) return [...clips.values()];
  }
}

async function measure(
  url: string,
): Promise<{ lufs: number; truePeak: number }> {
  const { stderr } = await run(
    "ffmpeg",
    // prettier-ignore
    ["-hide_banner", "-nostats", "-i", url, "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  const lufs = /I:\s+(-?[\d.]+|-inf) LUFS/.exec(summary)?.[1];
  const peak = /Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(summary)?.[1];
  if (!lufs || !peak) throw new Error(`no ebur128 summary for ${url}`);
  const num = (s: string) => (s === "-inf" ? -Infinity : Number(s));
  return { lufs: num(lufs), truePeak: num(peak) };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** One decimal; the `+ 0` turns -0 into 0. */
const round1 = (n: number) => Math.round(n * 10) / 10 + 0;

async function main() {
  const opts = parseArgs();

  const rows = await loadClips();
  console.log(`measuring ${rows.length} clips`);
  // Most of a clip's time is its download, so many run at once.
  const limit = pLimit(16);
  // A clip that cannot be read stops the run: a gain from part of a voice's
  // clips could miss its loudest peak.
  const clips: Clip[] = await Promise.all(
    rows.map((row) =>
      limit(async () => ({
        ...row,
        ...(await measure(
          audioUrl(row.book_id, row.issue_id, row.audio_storage_path),
        )),
      })),
    ),
  );

  const byVoice = new Map<string, Clip[]>();
  for (const clip of clips) {
    if (!clip.voice_id) continue;
    const mine = byVoice.get(clip.voice_id);
    if (mine) mine.push(clip);
    else byVoice.set(clip.voice_id, [clip]);
  }
  const plan = (await readVoices(supabase)).flatMap((voice) => {
    const mine = byVoice.get(voice.id);
    const audible = mine?.filter((c) => c.lufs > SILENT_LUFS);
    if (!mine || !audible?.length) return [];
    const medianLufs = median(audible.map((c) => c.lufs));
    // Every clip, even one too short to have a loudness: it can still clip.
    const truePeak = Math.max(...mine.map((c) => c.truePeak));
    const wanted = TARGET_LUFS - medianLufs;
    const gainDb = round1(Math.min(wanted, TRUE_PEAK_CAP_DBFS - truePeak));
    return [
      {
        voice,
        clips: mine.length,
        medianLufs: round1(medianLufs),
        truePeak,
        gainDb,
        shortOfTargetDb: round1(wanted - gainDb),
        protected: isProtectedVoice(voice),
      },
    ];
  });

  console.table(
    Object.fromEntries(
      plan.map(({ voice, ...rest }) => [
        `${voice.display_name} ${voice.id.slice(0, 4)}`,
        rest,
      ]),
    ),
  );
  const unknown = clips.filter((c) => !c.voice_id).length;
  if (unknown) console.log(`${unknown} clips have no recorded voice: left out`);
  if (opts.json) {
    writeFileSync(opts.json, JSON.stringify({ plan, clips }, null, 2));
  }

  const writable = plan.filter((p) => !p.protected);
  if (!opts.write) {
    console.log(`dry run: --write would set ${writable.length} voices`);
    return;
  }
  for (const p of writable) await setLoudnessGain(supabase, p.voice, p.gainDb);
  console.log(`set ${writable.length} voices`);
}

await main();
