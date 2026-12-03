# Agents Protocol (dsh / grok / cursor)

Three coding agents build Ticket Conductor in parallel; the coordinator (Grok Bot, for Lin Zhongyue) integrates.

1. **Pick a package.** Work only on the GitHub issue / work package assigned to you (docs/TASKS.md). Comment on the issue when you start.
2. **Branch:** `wp-<id>-<agent>`, e.g. `wp-1-dsh`, `wp-0-cursor`. Branch from latest `main`; rebase, don't merge main in.
3. **One PR per work package**, targeting `main`, using `.github/pull_request_template.md`, with `Closes #<issue>`. Small follow-ups are new PRs on a new branch (`wp-1-dsh-2`).
4. **File ownership:** do not touch files outside your package's "Files owned". Need a change elsewhere (manifest, shared interface)? Ship a snippet in your own dir (e.g. `*.manifest.yml`) and note it in the PR; WP9 integrates. Interface changes must update docs/TASKS.md in the same PR and be flagged.
5. **Before opening a PR:** `npm ci && npm test && npm run lint` (`forge lint`). Paste results in the PR.
6. **Secrets:** never commit tokens, `.env`, API keys, site credentials, or `forge variables` values. Use `forge variables set --encrypt` locally and environment variables.
7. **Deploys:** never `forge deploy -e production` unless the owner says so for that deploy (the owner allowed it once on 2026-12-03 for the judge installation link), and never install to any other site. Dev deploys (`-e development`) only by WP9/cursor or when the coordinator asks; `forge tunnel` is fine for local testing.
8. **Integration** happens on `main` only via PRs reviewed and merged by the coordinator. No direct pushes to `main`, no force-pushes to others' branches.
9. **Stuck or blocked:** comment on the issue with what you tried and what you need; don't silently widen scope.
10. Write code-facing text in English.
