<!-- fleet corefile: CLAUDE-base.md
     Copy to a new repo's root as CLAUDE.md next to the instantiated
     AGENTS.md. This layer is main-session/orchestrator concerns only.
     Everything shared lives in AGENTS.md so delegated prompts can shrink
     to "read AGENTS.md, then do issue #N." The model roster is not here: fleet
     rules/model-roster.md loads in every session through ~/.claude/rules,
     and this file holds only this repo's overrides. Run the sync-corefiles
     skill to re-apply the shared sections.
     Instantiated from fleet corefiles @ db3c9b0, 2026-12-28 -->

@AGENTS.md

# Claude main-session guidance

Everything above (AGENTS.md) is the shared rulebook. It applies to every
agent, including subagents. What follows is for the orchestrating Claude
session only.

## Model roster overrides

These win over the default roster in `~/.claude/rules/fleet-model-roster.md`,
which loads in every session.

| model         | cost | intelligence | taste | reachable via                                                                        |
| ------------- | ---- | ------------ | ----- | ------------------------------------------------------------------------------------ |
| space-bunny   | 10   | 7?           | ?     | `claude-bunny` (OpenRouter `stealth/space-bunny-alpha`), see below                   |

**space-bunny-alpha** (config from one audition here, row 146 in this
repo's `docs/decisions.md`; the `7?` and `?` are placeholders, not
scores):

- An OpenRouter stealth model, $0 per token while in stealth. It runs
  in the full Claude Code harness through `~/.local/bin/claude-bunny`,
  which sets the OpenRouter env for that one process, so AGENTS.md,
  CLAUDE.md and the hooks all apply. It is not an Agent tool model;
  launch it from Bash in its own worktree like cursor-agent.
- Delegate runs need `--strict-mcp-config`. With a custom
  `ANTHROPIC_BASE_URL` Claude Code loads every MCP tool schema up front,
  and the first #219 run filled its context with 163 Roboflow tools and
  stopped with auto-compact thrashing.
- On #219 (a bounded logic refactor) it built a diff that matched the
  old behavior exactly in 3 minutes, and fixed the review's three nits
  in 1. Treat it as a builder candidate, not a lane: one data point,
  no taste read, and no longer or judgment-heavy run yet.
- Stealth models often log prompts for their maker and can vanish or
  start charging. Its logging policy wasn't on its page. Keep secrets
  out of what it reads beyond the worktree `.env`.

## Session token hygiene

Per-task cost ≈ context size × wakeup count, whichever model leads,
because every background-task notification re-reads the whole
conversation. This section is spend policy (config); the measurement
behind it is fleet `docs/decisions.md` row 9.

- During big multi-stage rounds, builds beyond small surgical edits go
  to delegates picked from the default roster. Ordinary small tasks:
  author freely.
- A main session running a round by hand writes the specs, reviews
  targeted diffs, and merges. Under the `autopilot` skill, the autopilot
  launches a lead per issue and never builds, reviews or merges; each
  lead takes that work for its own issue and PR, up to the finish its
  launch message names. The autopilot's side lives in the `autopilot`
  skill, a lead's in its launch message and `delegate-issue`.
- In any session, a read that would pull 2,000-line files into the main
  context goes to a delegate that returns the 20 lines that matter.
- Batch verification into ONE delegated round with the complete
  checklist; every extra round-trip is a full-context wakeup.
- File follow-up work found mid-task as a `state/open` GitHub issue with
  enough context to start cold (`state/blocked` with `Blocked by: #N`
  when it waits on the current task), and stay on the current task; an
  idea goes to the repo's backlog. Subagents and delegates never comment
  on context hygiene (fleet `docs/decisions.md` row 61).

## Delegation mechanics

- Delegate prompt shape (the field-test exemplar `delegate-spec-task-67.md`,
  zero merge conflicts across 36 PRs): read AGENTS.md → issue #N is the spec → existing
  machinery to reuse → decisions already made → **Files you own / Do NOT
  touch** (mechanical lanes only; any other builder gets the issues in
  progress beside it and nothing off limits) → what it needs to verify its own work (config: Theo, https://youtu.be/DkNUoPbqdQ4 06:04-07:03) → gates → commit-but-don't-push.
- Check CLI availability before delegating (`command -v agent`,
  `command -v codex`, `command -v agy`); fall back to a Claude subagent if missing, with
  the same worktree isolation when it writes code.
- opus-5.6: the Agent tool with `model: 'opus'` and
  `isolation: 'worktree'`.
- grok: launch through the `cursor-agent` skill, which owns
  the command line; never a bare `agent`. codex: the `codex-review`
  skill for review, `codex-computer-use` for computer use. The skills
  are the one home for CLI flags, so a CLI change touches only them.
- **Two-deadline rule on any external wait** (field-test E3): arm an ack
  timeout and a completion timeout the moment the wait starts; silence is
  not success. Numbers, fallback, and BAD/GOOD live in the `babysit-pr`
  skill.
- **Every "done" from a delegate is a claim requiring one artifact
  produced by someone other than the builder.** The verifier runs the
  check itself, and the artifact must be one that would look different
  if the claim were false. Accepting the builder's own screenshot or
  log doesn't count (field-test E1/E4: the builder self-attested a
  design match nobody independently checked). Builders over-deliver
  against tight specs; verifiers under-verify unless forced to produce
  artifacts. Keep the verifier separate from the builder for anything
  user-visible.
- A fact outside the working tree (docs, a vendor API, pricing) goes to the `scout` agent, which has no shell or grep. Recon inside a codebase or corpus goes to an opus-5.6 subagent when the read is big enough to keep out of your context. One independent review outside a PR's review lane goes to the `reviewer` agent (scout and reviewer both live in fleet `agents/`, installed machine-level); a PR's own review follows the roster's review lanes. A multi-model panel goes to the `interrogate` skill.

## Repo-specific orchestration

- Browser and computer-use verification is one delegated round with the whole checklist, audio playback included. Any lane that sends real pointer and keyboard input may run it: codex (the `codex-computer-use` skill), Claude computer use, or a subagent driving a browser MCP (chrome-devtools, claude-in-chrome). Pick the one that is free; codex is not the only lane (owner call 2026-10-04, `docs/decisions.md` row 277). A browser MCP from the main session is fine for one screenshot plus one console read, nothing more. The reason is the 2026-07-15 owner audit: 92% of usage happened above 150k context, browser-MCP ping-pong from the main loop was 12% of it, and one 13-hour session with ~60 wakeups burned 17.7M cache-read tokens.
- Cursor Cloud agents are a further lane for a browser check (row 277). The hosted environment for this repo is set up; "Cursor Cloud specific instructions" in AGENTS.md is what the agent reads there. Start one with a PR comment that tags `@cursoragent`, names the model and says where the result goes. Name grok or composer: those cost nothing extra there. It runs apart from this machine, so it does not compete with a local codex or browser-MCP round for the screen; whether two local rounds can share the screen is untested. Its browser use is untried here: if a check fails to run, use a local lane and say so in the report. The spend and prod-write rules apply to it unchanged. A comment that works as written:
  - `@cursoragent check out this PR, start the dev server, open the app in the browser, click button A, and confirm the blue square shows up. Record a video of the test and post the result as a PR comment.`
- Every delegate brief restates four AGENTS.md rules (config): copy `.env` into the worktree, never set `SKIP_ENV_VALIDATION`, the Spend line (no Gemini, ElevenLabs or Roboflow call unless the task is that spend or the brief hands over a share of the PR's paid-check budget), and `pnpm format:write` before commit.
- Review lanes (config): a Gemini prompt or kid-facing copy goes to the fable `reviewer` agent; pipeline and credit logic go to gpt-6.2 Sol (`codex-review`).
- DB reads go through Supabase MCP as SELECTs (config). Schema changes are migration files under `supabase/migrations/`, applied by the lead under the standing approvals in AGENTS.md ("Verifying here"), never by a delegate.
- voice-lab boundary: the rule is the "voice-lab" entry in the AGENTS.md glossary.
