# Milestones — Ticket Conductor (Codegeist 2026)

Deadline: **Tue Dec 22, 2026, 12:00 PM Pacific** (Dec 23 04:00 Beijing). Demo video under 5 min, public on YouTube; Forge installation link for judges.
Target submit: **Sun Dec 20** (Dec 21–22 are buffer). Development environment only; no paid Forge usage.

| # | Milestone | Due | Status |
|---|-----------|-----|--------|
| M1 | Core loop stable on dev + KVS usage back inside the free tier (watchdog gate, fewer empty reads), headless dev-dispatch checks green | Sun Nov 8 | In progress |
| M2 | Novelty complete: blast-radius preview + compensating rollback, approval gates as DAG nodes, budget/critical-path ETA, chaos/self-heal proof mode (novelty.md #4–#7) | Sun Nov 22 | Not started (#1–#3 + lead loop done) |
| M3 | Hardening + feature freeze: E2E on demo site, Rovo UI pass, error copy, perf | Sun Dec 6 | — |
| M4 | Demo data cleanup + video recorded (docs/VIDEO.md) | Sun Dec 13 | — |
| M5 | Devpost copy final, YouTube public, install link verified | Fri Dec 18 | — |
| M6 | Submit on Devpost | Sun Dec 20 | — |

## Status log

- **2026-11-01** — Big day: step DAG (#34), LLM workers (#31), lessons change the plan (#35), flight recorder replay/fork (#36), Conductor as a tool for other agents (#33), skill library + briefs (#37/#38), SuperAgent lead loop with wave digests (#39), plus fixes #25–#27, #32, #40–#42 all merged. Novelty #1–#3 done. **Risk:** Forge KVS hit the 100% free-read alert; PR #43 (watchdog gate, 15-min scans) open and awaiting review. Deploy and dev/Rovo tests paused until reads are under control.
