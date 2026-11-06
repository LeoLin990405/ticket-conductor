# Milestones — Ticket Conductor (Codegeist 2026)

Deadline: **Tue Dec 22, 2026, 12:00 PM Pacific**. Demo video under 5 minutes, public on YouTube. Forge installation link for judges.

Target submit: **Sun Dec 20**. Dec 21 and Dec 22 are buffer only. Development environment only. No paid Forge usage. No production deploy.

**Decision 2026-11-01.** November is architecture, features, and simulation tests. No live Jira or Rovo runs, so the Forge KVS free tier is not spent on dev traffic. Forge LLM has no free quota, and `CONDUCTOR_LLM=off` stays set in development through November. From **Mon Dec 1** the demo site is where end-to-end testing happens. Finish that pass by about **Sat Dec 12**. Turn the LLM on only to record the demo video. Then Devpost copy. Submit Sunday Dec 20.

| # | Milestone | Due | Status |
|---|-----------|-----|--------|
| M1 | Core loop + simulation harness green | Sun Nov 8 | Done |
| M2 | Novelty #4–#7 from docs/novelty.md complete in simulation | Sun Nov 22 | In progress |
| M3 | Architecture freeze + docs | Mon Nov 30 | — |
| M4 | Live end-to-end + Rovo UI pass + fixes | Sat Dec 12 | — |
| M5 | Demo data cleanup + video with the LLM on | Wed Dec 16 | — |
| M6 | Devpost copy, YouTube public, install link | Sat Dec 19 | — |
| Submit | Submit on Devpost | Sun Dec 20 | — |

Novelty #4 is blast-radius preview and compensating rollback. #5 is human approval gates as DAG nodes. #6 is the cost and latency budget with a critical-path ETA. #7 is the chaos / self-heal proof mode. #1–#3 (flight recorder, Conductor as a tool, lessons that change the plan) are already on main.

## M1 — Core loop + simulation harness green (through Sun Nov 8)

The simulator in `tests/simulation/` drives the real handlers. GitHub Actions runs it with no site and no secrets. A scenario fails if its KVS read or write bytes exceed the budget in `tests/simulation/budget.mjs`.

- **2026-11-02** — Land the simulation harness: in-memory KVS (query included, read/write byte counters), async queues, Jira REST, Confluence CQL, scripted Forge LLM, Rovo action invocation, and a fake watchdog clock. Scenarios for the lead loop, parallel waves, briefs, comments, watchdog recovery, approval resume, lessons, replay/fork, tool handoff, LLM fallback, and prompt injection.
- **2026-11-03** — Done. Reviewed every scenario against the lead loop, the effect applier, and the watchdog. Tightened assertions that could pass for the wrong reason. No product bug: a finding that is not in the summary stays out of the lead prompt and out of the next wave, a human continue records the actor and the command, replay skips every applied effect, a blocked lesson run posts no comment, and a watchdog retry does not create a second child. Each scenario's KVS budget is the measured run plus about 15%.
- **2026-11-04** — Done. Duplicate dispatch and idempotent effect keys are covered. Concurrent `dispatch-run` creates one child issue per step. Each child has one comment. A second `enqueueEffect` with the same key does not push. Redelivering every applied effect and every finished step adds zero Jira writes and zero KVS writes (31,174 read bytes measured on that redelivery).
- **2026-11-05** — Done. A cyclic plan is rejected with no KVS write and no queued effect, and the watchdog retries only the overdue queued step while the waiting step keeps attempt 0 and its one child. When that chain finishes, the downstream brief quotes the upstream `dependencyContext`.
- **2026-11-06** — Done. A risk-review output that fails its schema is repaired once, then the step is `blocked` with the post-repair errors and no child comment. A research call to `searchIssues` outside the brief is refused and adds no Jira call.
- **2026-11-07** — Done. `npm test` on main: 286 pass, 1 skipped, 0 fail. Simulation job green. No scenario is within 5% of its KVS cap, so nothing was trimmed. Closest is `dag-waves` at reads 663,998/764,000 and writes 195,507/225,000 (87%). The other locked totals are unchanged from the measurements in `tests/simulation/budget.mjs`.
- **2026-11-08** — Done. M1 exit. Plan, dispatch, waves, summarize, and the one Epic memory comment pass under those budgets. No dev-site run. `CONDUCTOR_LLM` stays off.

## M2 — Novelty #4–#7 complete in simulation (Mon Nov 9 – Sun Nov 22)

Still no live Jira, no live Rovo, and `CONDUCTOR_LLM=off`. Every new behaviour gets a scenario and a KVS budget before it is called done.

- **2026-11-09** — Done. The card is `previewBlastRadius` in `src/blast/preview.js`: issues, comments, transitions, and fields from the plan and the effect templates. `plan-split` returns it before the plan-citation effect is enqueued. `startRun` computes it again from the steps it already loaded, before the first `createIssue` enqueue, and returns it on a copy so it is not a KVS attribute. No Jira call in either step.
- **2026-11-10** — Done. `get-run-status` and the Run panel recompute the same card from steps they already hold (no extra query). The panel renders `panelModel` above the plan card. Scenario `blast-preview` plans a 3-step chain, asserts zero Jira mutations, dispatches, asserts zero Jira mutations again, drains, and pairs every certain and if-done row with a fake-Jira mutation. The only recorded write outside the card is the omitted `[Conductor wave]` comment. Applied effect request keys match the card except that wave report. An 8-step plan in the same process sets `gate.insert` and `gate.fits === false` without a store write. Measured KVS reads 346,183, writes 117,922. Cap reads 399,000, writes 136,000.
- **2026-11-11** — Done. `closeIssue`, `recordRemovedComment`, and `restoreStatus` are on the existing `effect-queue`. Close transitions the child to Done and adds `conductor-rolled-back`. It does not delete the issue. A comment delete that is already gone is applied, and the effect row is the record. `restoreStatus` writes only while the issue is still at `expectedStatusName`. `dependsOnKeys` waits without spending a try. The same request key does not push a second time. No new scope and no new queue.
- **2026-11-12** — Done. Scenario `blast-undo` finishes the 3-step plan (the draft step transitions the Epic to In Progress), undoes it, and the open board matches the seed. Children from `PAY-101` upward are Done and labelled, their comments are gone, and the Epic is back to To Do. Redelivering an applied undo effect adds 0 Jira calls and 0 KVS writes. A second Undo enqueues nothing (`created: false`). `replay-run` reports `duplicateWrites` 0. Measured KVS reads 609,260, writes 169,209. Cap reads 701,000, writes 195,000. The other scenario counters did not move.
- **2026-11-13** — Done. An `approval` step is a DAG node. `startRun` creates its child and leaves the step `waiting`, so it is not pushed to `step-queue`. A step whose `dependsOn` lists the gate stays `waiting`. A sibling with no such edge runs. `approveGate` is the in-process stand-in that reports the gate `done` and releases dependents. Scenario `approval-gate`: research finishes, the draft stays `waiting` at attempt 0, the watchdog scans 0 rows and retries nothing, then approve lets the draft finish. Measured KVS reads 261,778, writes 98,717. Cap reads 302,000, writes 114,000.
- **2026-11-14** — Done. `plan-split` calls `gateInsertion` before `createSteps` when `previewBlastRadius` says the score is at least 5 (or an external transition or field edit trips it) and the plan is under 8 work steps. An accepted lesson whose text says the step needs a person (`needs a person`, `needs approval`, `human approval`, `ask a person`) appends one gate and points only that step at it. It does not prepend `check-deps`. Scenario `approval-blast`: a 5-step plan stores 6 steps, every original step depends on the gate, no worker runs, the watchdog retries nothing. Measured KVS reads 114,343, writes 60,416. Cap reads 132,000, writes 70,000. Scenario `approval-lesson`: research finishes while the draft waits on the lesson gate. Measured KVS reads 336,138, writes 120,654. Cap reads 387,000, writes 139,000.
- **2026-11-15** — Done. Transitioning an approval gate's child to a Done-like status delivers the fake product trigger (`childIssueUpdated`), which calls `approveGate`. The gate is `done` with `actor`, `note`, and `generator: 'human'`. A second delivery does not queue the downstream step again. The dependent leaves `waiting` and finishes. The watchdog still scans 0 rows for those `waiting` steps and retries nothing. Scenario `approval-trigger`. Measured KVS reads 156,306, writes 58,924. Cap reads 180,000, writes 68,000. `blast-undo` reads moved to 788,098 because each undo transition now delivers the same trigger (writes stayed 196,418). Cap reads 907,000, writes 226,000. No new scope, queue, or step status.
- **2026-11-16** — Store a run budget: max steps, max model calls, and wall-clock. The simulator is the source of the numbers the panel will show.
- **2026-11-17** — Compute the critical path and an ETA from `dependsOn` and the step deadlines. Simulation asserts the path and a re-plan that merges two cheap steps when the budget is over.
- **2026-11-18** — Add simulator-only fault injection: kill a worker, duplicate an effect, and return a Jira 429. Not available outside the simulation and the development flag.
- **2026-11-19** — Record injected, healed, and duplicate-write counters on the run the panel already reads.
- **2026-11-20** — One scenario: three injected faults, three heals, zero duplicate writes, watchdog recovery, and the KVS budget still holds.
- **2026-11-21** — Re-run the M1 scenarios plus #4–#7. Fix any budget breach before December live testing.
- **2026-11-22** — M2 exit. Novelty #4–#7 green in simulation. No live Jira or Rovo. `CONDUCTOR_LLM=off`.

## M3 — Architecture freeze + docs (Mon Nov 23 – Mon Nov 30)

No new entities, scopes, or queue names after the freeze. Docs describe the code the simulator runs.

- **2026-11-23** — Freeze module boundaries. Write the freeze note: what is in, and what waits until after Codegeist.
- **2026-11-24** — Update docs/superagent-architecture.md so the lead loop, lessons, flight recorder, and skill briefs match the simulator.
- **2026-11-25** — Update docs/DESIGN.md for blast radius, approval gates, the run budget, and chaos mode. Review the manifest. Do not deploy.
- **2026-11-26** — Rewrite the docs/VIDEO.md shot list against the frozen flows: replay, lesson before/after, approval gate, undo, chaos counters.
- **2026-11-27** — Draft docs/DEVPOST.md from the frozen feature list. Leave the install link blank.
- **2026-11-28** — Panel copy for empty, blocked, awaiting-review, and the budget badge. Check it with the existing panel unit tests, not a site.
- **2026-11-29** — Read prompts/router.md and the skill packs against the action allowlist. The injection scenario still refuses extra effects.
- **2026-11-30** — M3 exit. Architecture frozen. Docs match the simulator. KVS budgets green. No live run.

## M4 — Live end-to-end + Rovo UI pass + fixes (Tue Dec 1 – Sat Dec 12)

First live use of the demo site. The LLM stays off (`CONDUCTOR_LLM=off`) so this pass does not spend model quota. Watch KVS reads after every session.

- **2026-12-01** — Confirm KVS reads are inside the free tier. Upgrade the development install only if scopes changed since the last install. Do not deploy production.
- **2026-12-02** — Seed the Payments project from demo/seed.json on the demo site.
- **2026-12-03** — Live happy path with the LLM off: plan, dispatch, one child per step, one comment per child, one Epic memory comment.
- **2026-12-04** — Live dependency waves and the lead stop/spawn path on the demo Epic.
- **2026-12-05** — Live stuck step via `CONDUCTOR_DEMO_STUCK_STEP`, one watchdog retry, then turn the flag off.
- **2026-12-06** — Live approval gate and a human resume from a comment on the Epic.
- **2026-12-07** — Live lesson: one failed run, accept the lesson, the next plan starts with check-deps. Note the KVS read delta.
- **2026-12-08** — Live flight recorder: replay adds no writes; fork reruns only the downstream step.
- **2026-12-09** — Rovo UI pass for conductor-router and the handoff agent. Actions only. Fix prompt or manifest bugs found in that pass.
- **2026-12-10** — Live blast-radius preview, undo, and the chaos proof, development site only.
- **2026-12-11** — Fix the live failures. Re-run those cases on the demo site and re-run the simulation job so a fix does not blow the KVS budget.
- **2026-12-12** — M4 exit. Live end-to-end checklist green on the demo site. LLM still off.

## M5 — Demo data cleanup + video with the LLM on (Sun Dec 13 – Wed Dec 16)

The model is on only for the recording. Turn it off again when the file is exported.

- **2026-12-13** — Clean demo issues, comments, and leftover runs so the board matches demo/seed.md.
- **2026-12-14** — Set `CONDUCTOR_LLM` on for the development site only. Record the research and draft-spec shots that need a model sentence.
- **2026-12-15** — Record the rest: watchdog, lesson before/after, replay and fork, handoff, undo, chaos counters. Cut to under 5 minutes.
- **2026-12-16** — M5 exit. Video file exported. Set `CONDUCTOR_LLM` back to off. Write down the KVS and LLM usage from the recording day.

## M6 — Devpost copy, YouTube, install link (Thu Dec 17 – Sat Dec 19)

- **2026-12-17** — Final Devpost copy and screenshots. Upload the video to YouTube as unlisted and check it is under 5 minutes.
- **2026-12-18** — Make the YouTube video public. Verify the Forge installation link resolves to this app. Do not deploy production.
- **2026-12-19** — M6 exit. Devpost draft complete, YouTube public, install link checked. Submission package ready.

## Submit

- **2026-12-20** — Submit on Devpost.
- **2026-12-21** — Buffer. No feature work. Touch the form only if Devpost rejects the submission.
- **2026-12-22** — Deadline 12:00 Pacific. Buffer only.

## Status log

- **2026-11-06** — Approval by child-issue transition (the 2026-11-15 item), ahead of the calendar. `childIssueUpdated` calls `approveGate` when the updated issue is an approval gate's child and the new status is Done-like (`done`, `closed`, `resolved`, `complete`, `completed`). The stored output is `approved`, `actor`, `note`, and `generator: 'human'`. A second event is `duplicate: true` and does not release dependents again. A non-approval child still gets a bare `done`. A failed or blocked gate stays that way. The simulator's fake Jira POST `/transitions` invokes that same handler, including the app's own undo transitions. `findStuckSteps` still ignores `waiting`. No new scope, no new queue, no new status, no dev-site run, `CONDUCTOR_LLM` stays off. `npm test`: 307 pass, 1 skipped, 0 fail (was 303 pass, 1 skipped, 0 fail). Previous simulation counters matched the locked measurements except `blast-undo` reads: 788,098 (was 738,139). Writes stayed 196,418. Cap reads 907,000, writes 226,000. New scenario `approval-trigger`: reads 156,306, writes 58,924 (cap 180,000 / 68,000). The gate and the draft stay `waiting` at attempt 0, the watchdog scans 0 rows, then the child transition to Done lets the draft finish.
- **2026-11-05** — Approval gates as DAG nodes (the 2026-11-13 and 2026-11-14 items), ahead of the calendar. `workerType` `approval` is a normal step on the existing `step` entity. `startRun` parks it as `waiting` and does not push `step-queue`. `findStuckSteps` still ignores `waiting`. A queued or running gate is parked back to `waiting` with no attempt increment and no push. `approveGate` reports the gate `done` through `reportStep`, which releases dependents. No new scope, no new queue, no new status, no dev-site run, `CONDUCTOR_LLM` stays off. The child-issue transition trigger (2026-11-15) is not wired. The lead loop does not insert a gate: a spawned wave is at most 3 issues, and finished steps are omitted from the card, so the two-wave demo stays under the threshold of 5. `npm test`: 303 pass, 1 skipped, 0 fail (was 295 pass, 1 skipped, 0 fail). The previous simulation counters matched the locked measurements except `blast-undo`. That plan transitions the Epic, which scores 7 and now inserts a gate. The scenario approves it, then undoes the run, including the gate's child (no worker comment, so `closeIssue` has an empty `dependsOnKeys`). Measured again: reads 738,139, writes 196,418 (was 609,260 / 169,209). Cap reads 849,000, writes 226,000. New scenarios: `approval-gate` 261,778 / 98,717 (cap 302,000 / 114,000), `approval-blast` 114,343 / 60,416 (cap 132,000 / 70,000), `approval-lesson` 336,138 / 120,654 (cap 387,000 / 139,000).
- **2026-11-04** — Compensating undo (the 2026-11-11 and 2026-11-12 items), ahead of the calendar. `closeIssue`, `recordRemovedComment`, and `restoreStatus` run on `effect-queue`. Close does not delete. `npm test`: 295 pass, 1 skipped, 0 fail. The previous simulation counters matched the locked measurements. Closest is still `dag-waves` at reads 663,998/764,000 and writes 195,507/225,000. `blast-undo` measured reads 609,260 / writes 169,209, capped at 701,000 / 195,000. A redelivered undo effect added no Jira call and no KVS write. No new scopes, no new queue, no dev-site run, `CONDUCTOR_LLM` stays off.
- **2026-11-03** — M1 exit (the 2026-11-07 and 2026-11-08 items) and the blast-radius preview (2026-11-09 and 2026-11-10), ahead of the calendar. `npm test` on main before the preview: 286 pass, 1 skipped, 0 fail. Simulation KVS matched the locked budgets. None is within 5% of its cap. Closest is `dag-waves` reads 663,998/764,000 and writes 195,507/225,000. After the preview, those same counters did not move, because the card is computed from steps the caller already loaded and is not written to KVS. `blast-preview` measured reads 346,183 / writes 117,922, capped at 399,000 / 136,000. The scenario shows the pre-dispatch card equals the fake Jira log except the one omitted wave report. Compensating kinds (2026-11-11) are not on the queue. No new scopes, no dev-site run, `CONDUCTOR_LLM` stays off.
- **2026-11-05/06** — Simulation covers the dependency graph and the skill contract. `dependency-graph` rejects `0 -> 1 -> 0` before a run exists (0 KVS reads, 0 KVS writes, empty queues, no Jira calls), then dispatches a two-step chain. After the queued step is 10 minutes old the watchdog scans 1 row, journals one `step.retried` for that research step at attempt 1, and does not retry the `waiting` draft or write to Jira again. When the chain finishes, the draft's `dependencyContext[0].output.summary` is the research summary and `brief.upstream` quotes it. `schema-repair` sends a risk-review object with no summary, `notes` as a string, and `confidence: "high"`. One model call. The journal's `step.failed` detail lists `$.notes must be an array` and `$.confidence must be a number`, and does not list `$.summary is required`. The step is `blocked`, output is empty, and the only applied effect is the dispatch `createIssue`. `brief-tool` plans research with `allowedTools: []`. The worker blocks with `TOOL_NOT_ALLOWED` for `searchIssues` and the Jira call count does not move; there is no search, no comment effect, and one applied `createIssue`. No product bug: plan-time `parsePlanSteps` already throws before `createRun`, `findStuckSteps` does not query `waiting`, `releaseWaitingSteps` stores `dependencyContext` and the worker rebuilds the brief, and `validateWithOneRepair` plus the tool guard already block the step. Measured KVS bytes, capped at about 15%: dependency-graph 322330/96900, schema-repair 44838/19133, brief-tool 44674/18791. `CONDUCTOR_LLM` stays off. No dev-site run.
- **2026-11-04** — Simulation covers duplicate dispatch and idempotent effect keys. Two concurrent dispatches push one `createIssue` per step and queue only the ready step. Three in-flight deliveries of the same effect call Jira once. A later redelivery of every applied effect and every finished step message does not write to Jira or to KVS again (`tries` stays 1, one `effect.written` phase `applied` per key). A second `enqueueEffect` for `child-issue` returns `created: false` and does not push. That matches the effects module: the queue is at-least-once, and the applier is what drops the duplicate, not a second push from enqueue.
- **2026-11-03** — Reviewed the simulator against the real lead loop, effect applier, and watchdog. Assertions that used to pass on any `lead_decision`, on any one skipped replay effect, or without checking the comment ledger now require the specific journal, one child per step, and one applied effect per child. No defect in those paths. KVS budgets in `tests/simulation/budget.mjs` are locked to the measured totals plus about 15%. `CONDUCTOR_LLM` stays off. No dev-site run.
- **2026-11-02** — Simulation harness is in GitHub Actions. In-memory fakes cover KVS (including query, with read/write byte counters), the async queues, Jira REST, Confluence CQL, `@forge/llm` (scripted replies and failure modes), Rovo action invocation, and a fake clock for the watchdog. Scenarios drive the real app through the lead loop and a step DAG, parallel waves, sub-agent briefs, one comment per child plus one Epic memory comment, watchdog recovery, human approval and resume, lessons changing the next plan, flight-recorder replay and fork, Conductor called as a tool, LLM failure falling back to the template, and prompt injection that must not cause extra effects. Each scenario asserts a KVS byte budget. Nothing calls a live Atlassian site. November stays off the demo site; `CONDUCTOR_LLM=off` until the December video.
- **2026-11-01** — Big day: step DAG (#34), LLM workers (#31), lessons change the plan (#35), flight recorder replay/fork (#36), Conductor as a tool for other agents (#33), skill library + briefs (#37/#38), SuperAgent lead loop with wave digests (#39), plus fixes #25–#27, #32, #40–#42 all merged. Novelty #1–#3 done. **Risk:** Forge KVS hit the 100% free-read alert; PR #43 (watchdog gate, 15-min scans) open and awaiting review. Deploy and dev/Rovo tests paused until reads are under control.
