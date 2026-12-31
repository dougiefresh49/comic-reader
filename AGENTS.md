# Comic Reader

"Audible plus Kindle for comics", built for my family. Kids tap a speech bubble and hear that character while the words light up. Next.js 15 App Router, React 19, Tailwind, TypeScript, Supabase. pnpm only.

- What a kid hears and reads has to be right: the right speaker, the right voice, highlights on the word being spoken.
- **Production is live everywhere.** Local `pnpm dev` and every save in the review editor or admin write the production database, so save, change data or reset a pipeline only when the task names it. A merge to `main` deploys; if it breaks, revert the PR. Promote and rollback in Vercel are mine.
- **Paid calls** (ElevenLabs, Gemini, Roboflow) need my yes or a budget the issue names, with one standing exception: each PR may spend up to 5,000 ElevenLabs credits and $2 of Gemini and Roboflow to check its own change, on the `smoke-test` book or single bubbles. That's one budget per PR: a delegate spends only the share it's handed. The PR says what you spent and which real bubbles you overwrote. A full ingest of a real issue always asks.
- Hooks in `.claude/hooks/` block paid commands, `.env` reads by delegates and `rm` on assets. `LIVE_API_OK=1` in front of a command is only for spend that's covered above. The review editor and admin have paid buttons no hook sees: context, cues, audio, ingest, Voice Design.
- **Protected voices:** never re-clone, swap, archive, delete or edit any `active` voice for Michelangelo, Donatello, Raphael or Master Splinter, here or in ElevenLabs. The only write allowed is `keep_active` to true. For other voices, at most five adds or edits per PR; we share 30 slots with other projects.
- **Migrations:** once the review is clean, the lead applies it, then merges right away. `pnpm db:push` is a dry run, `LIVE_API_OK=1 pnpm db:push --apply` applies. Before one that drops, renames, deletes or overwrites data, save a copy of those tables outside the repo and say where in the PR. Delegates never apply one.
- A new `public` table needs its grants in the same migration, and never gives `anon` or `authenticated` writes. A new RPC revokes execute from `public, anon, authenticated` and grants it to `service_role`.
- Every query on `issues` filters by `book_id` and `id`; `issue-1` exists in more than one book.
- Gemini model names live in `src/lib/models.ts`. Its prompts decide what kids hear, so don't tidy them.
- A new worktree needs `.env` copied from the main checkout. Never set `SKIP_ENV_VALIDATION` to get past a local check.
- The repo is public: no keys, private paths or clone-source filenames in commits or screenshots. PR screenshots go on the `verification-artifacts` branch. The voice-lab checkout is read-only from here.
- How audio sounds never holds a merge: put playable links in the report and merge.
- No test suite. Gate: `pnpm format:write`, `pnpm typecheck`, `pnpm lint`, plus running the thing you changed.
- The `release` label bumps the version and may cost a Gemini call; one PR at a time.
- CI's `spine-lint` fails every PR unless each open issue has exactly one `state/*` label. File new ones as `state/open`. When you start, set `state/working` and comment `claimed by session <id>, doing <what>`.
- **Cursor Cloud:** secrets are already in the environment, so no `.env`. Start with `pnpm exec next dev --turbo --hostname 0.0.0.0 --port 3000`. Leave `onlyBuiltDependencies` alone.
