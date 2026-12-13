# Ticket Conductor — demo video

Codegeist 2026 demo for Apps for Software Teams (bonus: Best Agents). The finished picture is under 5 minutes (300 seconds). Devpost rejects a longer file. The spoken block below stays inside 450 words, which is 3:00 at 150 words per minute. `tests/scenarios/wp7.test.mjs` counts those words. Shot cues are not spoken.

The picture is the seeded Payments project in [demo/seed.md](../demo/seed.md). Every shot below is a flow `main` already runs in `src/` and `tests/simulation/`. The boundaries are [docs/freeze.md](freeze.md), [docs/DESIGN.md](DESIGN.md), and [docs/superagent-architecture.md](superagent-architecture.md).

## Narration

<!-- narration:start -->

An agent that writes to Jira is hard to trust. You cannot see what it will change, stop it halfway, or take a change back. Ticket Conductor turns one Rovo chat on a Jira Epic into a supervised run, and Jira stays the ledger.

The Router may call only plan-split, dispatch-run, get-run-status, recall-memory, record-decision, replay-run, and fork-run.

I am on the Epic Ship payment refunds, in Payments. The Run panel is empty. I open Rovo and use the starter Plan and run this Epic.

I ask for three steps: research the refund issues, draft the refund API so a refund is idempotent on the payment id, and check the capture dependency. No lesson is accepted, so the stored steps are those three. The blast-radius card lists the child issues and the comments. The score stays under the threshold. I confirm the plan, then dispatch. One child appears per step. Each comment ends: built-in rules, no model call.

A research step fails. The Lessons tab shows the failure as proposed. I plan the same three steps again. The graph matches the first plan. I leave it proposed.

I then send six steps, with a test plan and a risk review. The proposed lesson stays out of that plan. Six children meet the threshold. The plan appends Approve blast radius, and each original step depends on that gate. Dispatch creates the gate's child and leaves the gate waiting. While it is waiting I ask for status. The reply shows the run budget, the critical path, and the time left. I open that child and transition it to Done. The issue trigger approves the gate and stores a human decision. The waiting steps then run. The risk review lists five risks from the Epic's own rules.

I scrub the flight recorder, then replay. Applied effects are skipped, and duplicate writes stay at zero. Fork keeps the finished prefix and reruns only the downstream step.

Compensating effects then close each child as Done, add the rollback label, remove the comments, and restore an Epic status this run changed. The issues stay in Jira.

I go back to the lesson and press Accept. The next plan starts with check-deps, and the later steps wait on that new step. Recall cites the lesson. The Epic gets one comment whose header is Conductor plan.

A separate development proof arms three faults on one research step. The panel line then reads three injected, three healed, zero duplicate writes. One child. One comment.

You see every write before it happens, a person opens the gate, and undo takes the changes back. A lesson and a playbook shape the next plan. A hint names one person and assigns nobody.

<!-- narration:end -->

## How to record

Record on the development site in the M5 window, after [demo/seed.md](../demo/seed.md), following [docs/RECORDING.md](RECORDING.md). This page is the shot list for that later recording. It is not a claim that the cut has been filmed. This page does not change Forge variables. Record with CONDUCTOR_LLM off, the same build judges install. Every comment on camera is written by the built-in rules and ends "Source: built-in rules, no model call." (the risk-review and test-plan checklists end "Source: built-in rules from skills/risk-review.md, no model call." and the same line for test-plan). No shot depends on a model call. Cut from a running panel to the finished panel. The step deadline is 12 minutes and the watchdog interval is five minutes. Do not film either wait. Do not film the poll climbing from 2 seconds to 30 seconds. `nextPollDelayMs` refreshes a `running` or `awaiting-review` panel on its own. Cut on the next status change. Hover a lozenge for the short why, and move on.

State the goal in every chat line, and read the goal on the Plan split card before confirming. The agent has no tool that reads a Jira issue: the prompt takes the goal from the user's words, else the Epic description if it is in the chat, else the Epic's summary line, never from a recalled memory. In one live check on development the goal still came from a recalled decision, so the card is the check. A goal that exactly matches the goal of one saved playbook starts from that playbook's steps.

Rovo's own confirm card is what a person accepts. `dispatchRun` does not read a confirm field. `plan-split` is CREATE and `dispatch-run` is UPDATE, so the product shows that card.

Undo has no Rovo action and no panel button. Start it off camera with the development webtrigger's undo body (`devDispatchWebtrigger`, which calls `planCompensations` and `enqueueCompensations`), then film the board and the Jira changes list. Put an on-screen caption "Development site only" on the undo shot and the chaos shot: a judge install cannot start either. Judges install the same model-off build this page records, so every other shot is what an install does.

The budget and the ETA are the Rovo reply from `get-run-status` and the header badge from `budgetBadgeCopy`. `loadRun` attaches `schedule`. The panel header draws the status lozenge, that badge, and, once a counter has moved, the chaos line. Film the reply and the badge. Hover the waiting-gate lozenge. The tooltip text is `stepWhy`, clipped to 180 characters. `runWhy` is the run lozenge, and only while the run is awaiting review. `planning` does not poll.

The chaos shot is a second run. The development fault gate is the one `isFaultInjectionEnabled` opens for a development app. Do not film the webtrigger secret or the variable value. `devDispatchWebtrigger` with an injectFault body returns the gate result and does not plan.

This cut does not film the lead loop. `maybeReviewWave` and `gateLeadDrafts` use the same gate rule on a spawned wave. They are not a shot here.

## Recording runbook

The step-by-step for the filming days (2026-12-14 and 2026-12-15) is [docs/RECORDING.md](RECORDING.md). It has, per shot below, the exact line to type in the blue Ticket Conductor chat, the panel and comment text to expect as main builds it, and the steps outside the chat (the webtrigger calls for undo and the chaos proof, the stuck-step variable, the development deploys). It starts with a model-off pre-flight and a list of open decisions, and it gives a shoot order that differs from the cut order below. The 12-13 cleanup that comes first is in [demo/seed.md](../demo/seed.md).

Open decisions that change shots on this page, as of 2026-12-06:

- The Epic for the empty panel. Runs stay in the app's storage after Jira issues are deleted, so PAY-1 and PAY-2 will always list runs.
- The chaos proof. Since #179 the armed faults are stored on the run. On 2026-12-09 run `1145aa59` on the development site showed the shot's line, "3 faults injected, 3 recovered automatically, 0 duplicate Jira writes", about 17 minutes after dispatch (docs/RECORDING.md decision 2). If the counters stay at zero on the day, the chaos shot and its narration sentence need replacing.
- Undo and the chaos proof need CONDUCTOR_APP_ENV and the fault flag set on development and a development deploy, done by the owner.

## Shot list

The Seconds column is the picture, including a short hold after the spoken line. The sum has to stay under 300. The narration is read across these shots. It is not a separate timeline.

| Seconds | Shot | Surface | Driven by |
|---:|---|---|---|
| 12 | Empty panel | Issue panel `run-panel` (title Conductor run) on Epic Ship payment refunds, then Rovo on `conductor-router`. The starter "Plan and run this Epic" is visible. | `loadRunsForIssue` |
| 22 | Blast card, under the threshold | Rovo reply, then the Run tab blast card. Three steps, no new child in the navigator. | Action `plan-split`, `planSplit`, `previewBlastRadius`, `panelModel` |
| 16 | Dispatch | Rovo reply with the run moving to running. Run tab step table, one child per step, and the step count line. | Action `dispatch-run`, `dispatchRun`, `startRun`, `runProgressCopy` |
| 22 | Lesson, before | Lessons tab, status proposed. Then a second three-step plan whose graph matches the first. Leave it proposed. | `recordFailureLesson`, then action `plan-split` through `applyMemoriesToPlan` |
| 22 | Approval gate on the graph | Rovo plan reply and the Run tab graph. Six steps, a test plan and a risk review among them, plus "Approve blast radius". The lesson is still proposed. | Action `plan-split`, `applyBlastGate`, `gateInsertion` |
| 14 | Gate stays waiting | Run tab graph and step table after dispatch. Gate child exists. Dependents are waiting. Hover the gate lozenge. | Action `dispatch-run`, `startRun`, `isApprovalGate`, `planRowAfter`, `stepWhy`, `layoutDependencyGraph`, `nextPollDelayMs` |
| 18 | Budget and critical-path ETA | Rovo reply of get-run-status while the gate is waiting. | Action `get-run-status`, `getRunStatus`, `scheduleFor`, `criticalPathOf` |
| 20 | Approve by transitioning the child | The gate's child issue. Transition it to Done. Then the Run tab: the gate is done and a dependent leaves waiting. Then the risk review's child: five risks taken from the Epic's rules. | Trigger `child-issue-updated`, `childIssueUpdated`, `approveGate`, `runChecklist` |
| 20 | Replay | "Run finished" banner, then the Timeline tab flight recorder, Replay run, and the replay result. | `runStageCopy`, `buildTimeline`, `scrubTo`, action `replay-run`, `replayRun` |
| 16 | Fork | Timeline tab step number and Fork run. The panel loads the new run and shows the "This run is a fork" banner. | Action `fork-run`, `forkRun`, `selectForkSets` |
| 20 | Compensating undo | Jira board and the Run tab Jira changes list, after the off-camera call. Children are Done and labelled. Comments are gone. | `planCompensations`, `enqueueCompensations` |
| 10 | Accept the lesson | Lessons tab, Accept. | Resolver `lessonOp`, `acceptLesson` |
| 22 | Lesson, after | Rovo plan reply, Run tab plan, Memory tab, Epic comment. Three steps, so the score stays under the threshold. | Action `plan-split`, `applyMemoriesToPlan`, `publishPlanCard` |
| 20 | Chaos counters | Run tab header line on the proof run. | `injectFault`, `chaosSummary`, `readChaosCounters` |
| 12 | Named playbook | Rovo plan reply, then the Run tab graph. The goal names the playbook. The second plan reuses that DAG. No Confluence page. | `savePlaybookFromRun`, `selectPlaybook`, action `plan-split` |
| 10 | Assignee hint | Research child comment and the Run tab header line. One sentence. Nobody is assigned. | `routingHintFromIssues`, `routingHintSentence`, `routingHintCopy` |
| 8 | End card | Title card: preview, lesson, playbook, hint, gate, budget, undo, replay. | `loadRun` |

### Empty panel

Surface: the issue panel, then Rovo. `loadRunsForIssue` in `src/resolvers/panelData.js` returns no runs, so `src/frontend/index.jsx` shows the empty state. Header "Nothing planned for this Epic yet". The description names the Agents menu, Ticket Conductor, the starter "Plan and run this Epic", and the Plan split and Dispatch run cards. No action has run.

### Blast card, under the threshold

Ask for the first three titles in the plan steps of [demo/seed.json](../demo/seed.json): research, draft-spec, check-deps. Action key `plan-split` calls `planSplit` in `src/actions/index.js`. That calls `previewBlastRadius` in `src/blast/preview.js` before any Jira write. `loadRun` passes the card through `panelModel`. While the run is planning, the Run tab opens with the SectionMessage "Blast radius: what this run changes in Jira" and the DynamicTable of rows (Change, Where, Content, When).

`BLAST_THRESHOLD` is 5. One point per child issue. Three children score 3, so `applyBlastGate` appends nothing. Comments on those children add no points. The issue navigator has no new children. The memory comment is if-done. The wave report is omitted.

### Dispatch

Action key `dispatch-run`. `dispatchRun` calls `startRun` in `src/run/stateMachine.js`. The returned object carries the blast-radius card on this planning transition. The panel step table shows the step number, title, type, status, retries, and the child key. Retries are 0. Under the run lozenge, `runProgressCopy` prints a count such as "1 of 3 steps done · 2 running". When the three steps are done, the summary step is added and the line reads "3 of 3 planned steps done · summary done". `runStageCopy` then shows the "Run finished" banner, which names the three child issues. The Epic's `[Conductor memory]` comment from `buildMemoryComment` starts "Run "Ship payment refunds" completed 3 steps." and lists each step in one plain line.

### Lesson, before

A failed research step is what scenario `lessons` in `tests/simulation/scenarios.test.mjs` uses. `recordFailureLesson` in `src/memory/lessons.js` stores a proposed lesson with votes 0. The Lessons tab lozenge reads proposed. A second `plan-split` of the same three steps calls `applyMemoriesToPlan` and injects nothing, because the lesson is not accepted. The dependency graph matches the first plan. The blocked run posts no comment.

### Accept the lesson

The Accept button calls resolver `lessonOp` with op accept. That is `acceptLesson`. Status becomes accepted and votes are at least 1. The lesson text has to share words with the goal or the next plan still skips it. `RECALL_BUDGET_BYTES` in `src/memory/lessonText.js` is 1536. Citations stop at that budget.

### Lesson, after

The next `plan-split` calls `applyMemoriesToPlan` before the steps are stored. The usual change is a leading check-deps whose dependsOn is empty. Later indexes shift up by one and depend on that new step. `publishPlanCard` and `recordPlanCitations` run because a lesson was applied. The Epic comment text starts with `[Conductor plan]`. The Memory tab, from `describeRunMemory` in `src/memory/index.js`, shows the lesson as "Past lesson (this project):" followed by its text, under "Lessons that changed this plan". The panel no longer shows the lesson id. The Run tab plan repeats it under "Past lessons changed this plan".

Keep this plan at three original steps so the score stays under `BLAST_THRESHOLD`. A person-lesson ("needs a person", "needs approval", "human approval", "ask a person") is a different path: `lessonAsksForPerson` appends one approval step and does not prepend check-deps. This shot is the check-deps path.

### Approval gate on the graph

Record this plan while the lesson is still proposed. Only an accepted lesson is injected, so these six steps stay as sent. Accepting first would prepend check-deps and this graph would be a different plan.

Send the six steps of L4 in [docs/RECORDING.md](RECORDING.md): the seed's first four, then a test plan and a risk review in place of the seed's last two. Six children score 6, which meets `BLAST_THRESHOLD`. `planSplit` calls `applyBlastGate` in `src/run/approval.js`, which calls `previewBlastRadius` and then `gateInsertion`. The appended step is titled "Approve blast radius", worker type approval, and its own dependsOn is empty. Each original step gains that index on dependsOn. Original indexes do not move. The Run tab graph from `layoutDependencyGraph` in `src/frontend/graph.js` lists the gate first, because its dependsOn is empty, and the original steps below it, indented by depth. The run is still planning, so every row's hint from `planRowAfter` reads "starts after you confirm the Dispatch run card".

`applyBudgetReplan` runs on this plan and leaves it. Seven work steps are inside `RUN_MAX_STEPS` (8). The critical path is the gate plus one downstream step, about 24 minutes, inside `RUN_WALL_CLOCK_MS`. The reason on that pass is within-budget. This merge is not the stall event `replan`.

### Gate stays waiting

`startRun` creates the gate's child with the same child-issue effect as any other step, stores the gate as waiting, and does not push `step-queue`. `isApprovalGate` is that check. A step whose dependsOn lists the gate stays waiting. The watchdog does not scan waiting rows. The step table shows the gate's child key and attempt 0. On the graph, `planRowAfter` gives the gate row "waits for a person to move PAY-84 to Done" with the gate's child key, and each step behind it "waits for step 6", the gate's index. Seen live on development on 2026-12-06 (runs `fb2d88d3` and `8fc9d5d6`).

Hover the gate lozenge. Tooltip shows `stepWhy`, the same gate sentence as the banner, clipped to 180 characters. Row order is `layoutDependencyGraph`: depth, then `idx`. Wave, status, and the hover text are not sort keys, so the row stays put when the lozenge changes. While this run is `running`, `nextPollDelayMs` refreshes the panel. Do not hold for the 30 second cap. `planning` does not poll.

### Budget and critical-path ETA

Ask Rovo for status while the gate is still waiting. Action key `get-run-status`. `getRunStatus` calls `scheduleFor` and `criticalPathOf` in `src/run/criticalPath.js` on the steps it already loaded, and `readRunBudget` in `src/run/budget.js`. `publicRun` in `src/actions/contract.js` puts the budget on the run. The reply also has `run.criticalPath` (indexes, keys, durationMs), `run.eta` (remainingMs, finishAt), and `run.budgetOutlook`.

`initialRunBudget` sets the caps from `RUN_MAX_STEPS`, `RUN_MAX_MODEL_CALLS` (28), and `RUN_WALL_CLOCK_MS` (8 times `STEP_DEADLINE_MS` in `src/run/dependencies.js`). The waiting gate stays on the path. A done step contributes nothing, which is why this shot is before the transition. `isWithinRunBudget` is a read. Going over a cap would leave the run status unchanged. This plan is inside the caps. Nothing here is written back onto `run.budget`.

The same numbers sit on `schedule` from `loadRun`. The header paints them with `budgetBadgeCopy`.

### Approve by transitioning the child

Open the gate's child from the step table and transition it to Done (or Closed, Resolved, Complete, or Completed). Module `child-issue-updated` runs `childIssueUpdated` in `src/triggers/childIssueUpdated.js`. For an approval child it calls `approveGate`, which calls `reportStep`. The stored output is `gateApprovalOutput`: approved, the actor on the event, the note "Transitioned to" plus the status name, and generator human. A second delivery is duplicate and does not queue the dependent again. The Run tab then shows the gate done and a dependent leaving waiting. A non-approval child still gets a bare done. The stored note keeps "Transitioned to Done", but the `[Conductor wave]` report from `buildWaveReport` and the `[Conductor memory]` run summary both list the gate as "approved" and do not count it as a step.

There is no Approve button on the panel. The transition is the approval.

### Replay

On the finished run, under the "Run finished" banner, scrub the flight recorder. The events come from `listEventsByRun`. `loadRun` calls `buildTimeline` in `src/recorder/timeline.js`. The range calls `scrubTo`. Scrubbing writes nothing.

On the Timeline tab, press Replay run. The same button is action key `replay-run` and resolver `replayRun` in `src/recorder/replay.js`. The result says whether any step would come out differently against today's Jira, how many Jira changes already happened and would be skipped, and that replay wrote nothing. `lessonsAt` is the lesson read at the run's createdAt and at now. A newer accepted lesson is named. The plan is not rewritten. The model is not called.

### Fork

Type the step index of the research step and press Fork run. Action key `fork-run`. `forkRun` in `src/recorder/fork.js` uses `selectForkSets` and `downstreamIdxs` in `src/recorder/graph.js`. The rerun set is the transitive dependsOn dependents of that step. An empty dependsOn means the step starts with the run. The new run stores `run.forkedFromRunId`. Copied steps stay done and keep their child. The panel calls `loadRun` on the new run id. The original run gains one `run.forked` event.

### Compensating undo

`planCompensations` reads applied effects and describes the inverse. `enqueueCompensations` in `src/effects/index.js` pushes those descriptors on `effect-queue`. The discriminator is `undo:` plus the forward kind and the forward request key, so a second call does not push.

| Forward kind | Compensation | What the applier does |
|---|---|---|
| createIssue | closeIssue | Transition the child to `CLOSE_STATUS_NAME` and add `ROLLBACK_LABEL` (`conductor-rolled-back`). The issue stays. |
| comment | recordRemovedComment | Delete that comment. A 404 is applied. |
| transition | restoreStatus | Transition back only while the issue is still at the expected status. |

Film the board and the Jira changes list: children Done and labelled, their comments gone, the Epic back where this run found it when a step had moved it. `isRollbackResidue` is how `blast-undo` recognises a closed, labelled child. `replayRun` after undo still reports duplicate writes 0. Scenario caps live in `tests/simulation/budget.mjs`.

### Chaos counters

A second run, one research step, matching scenario `chaos-proof`. With the development fault gate open, three `dev-dispatch` calls to `devDispatchWebtrigger` in `src/dev/devDispatch.js` arm the three `FAULT_TYPES` in `src/chaos/faults.js`: `kill-worker` on that step, `duplicate-effect` on the child-issue request key, and `jira-429` on the research-comment request key. `injectFault` stores each fault on that run (`run.budget.chaos.armed`, `src/chaos/state.js`), so the worker and the applier, other Forge functions, see it. `isFaultInjectionEnabled` is the gate. A production or staging app env stays closed.

Taking a fault counts it as injected. The heal is `recordKillHealed` when `watchdogHandler` retries the killed step, `recordDuplicateHealed` when the applier drops the extra delivery, and `recordJiraWrite` when the retry after the 429 applies. `updateChaosState` writes `budget.chaos` on the existing budget value. `readChaosCounters` returns zeros when that key is absent. `hasChaosActivity` is why the header stays quiet until a counter moves. The line from `chaosSummary` in `src/frontend/status.js` is "Fault drill: 3 faults injected, 3 recovered automatically, 0 duplicate Jira writes." One child. One comment. `chaos.duplicateWrites` stays 0.

Cut across the deadline. The first drain leaves the step running. The watchdog pass after the deadline is the kill's heal.

### Named playbook

Film this after a run has reached `done` with a line `[Conductor playbook name]` and a slug in the goal. The agent adds that line only when the chat asks it to save, name, or reuse the plan as a playbook, with the name given in the chat; without that request it sends no playbook line. `savePlaybookFromRun` stores that DAG as a memory fact (memType fact). The supervisor skill `conductor-playbook` is unchanged. The next `plan-split` calls `selectPlaybook` on memories it was already going to load. A hit seeds the plan, and `applyMemoriesToPlan`, `applyBlastGate`, and `applyBudgetReplan` still run. Film the second plan's graph. Do not open Confluence. A run that is still `planning`, blocked, failed, or awaiting review does not write the fact. If there is no saved fact, the graph is the caller's steps.

### Assignee hint

Open the research child's comment after that step has finished, and the Run tab header on the same run. Each related issue has a reason: its description, or the search words in its title plus type and status ("Mentions refund. Story, To Do."). The comment ends "Source: built-in rules, no model call." `routingHintFromIssues` counted people on the Jira search the research worker already ran. The sentence on both surfaces is `routingHintSentence`, also printed by `routingHintCopy`. An assignee reads as a likely owner. When nobody is assigned, the reporter reads as a likely prior contributor. A component name with no person leaves the comment and the panel as they were. Do not assign the child on camera. Do not open a Teamwork Graph screen. The seed issues do not name an assignee. On a site, the creator is often the reporter, so the sentence may name that person. If the search names nobody, skip the spoken hint and show the comment without that line.

### End card

Hold the title. `loadRun` is the read behind every panel shot on this page: the card, the graph, the lesson lists, the recorder, the chaos line, and the schedule the badge will draw later.

## What this cut has to show

- Flight recorder. Replay is `replayRun` (action `replay-run`). Fork is `forkRun` (action `fork-run`). Both shots are the Timeline tab.
- Lessons, before and after. Proposed and unchanged, then `acceptLesson`, then `applyMemoriesToPlan` prepends check-deps. Lessons tab, then Recall.
- Approval as a DAG node. `gateInsertion` adds the step. `childIssueUpdated` calls `approveGate` when the child transitions. The graph is the picture.
- Blast-radius preview and compensating undo. `previewBlastRadius` before any child, then `enqueueCompensations` on the board.
- Run budget and critical-path ETA. The Rovo reply of `get-run-status`, from `scheduleFor`, while a waiting gate is still on the path.
- Chaos and self-heal. The header line from `chaosSummary` after `injectFault`.
- A named playbook. `savePlaybookFromRun` after `done`, then `selectPlaybook` on the next `plan-split`. The graph is the picture. No Confluence page.
- An assignee hint. `routingHintFromIssues` on the research search this app already runs. The comment and `routingHintCopy` show one sentence. Nothing is assigned, and the Teamwork Graph API is not on screen.
- Panel poll and hover. `nextPollDelayMs` on a running panel, cut short. Hover is `stepWhy` on the waiting gate, clipped to 180 characters. `layoutDependencyGraph` keeps the row.

The Best Agents beat is the allowlist in the narration, and the workers showing up as step rows on the panel.

## Files the shots read

`src/actions/index.js`, `src/actions/contract.js`, `src/resolvers/index.js`, `src/resolvers/panelData.js`, `src/frontend/index.jsx`, `src/frontend/status.js`, `src/frontend/graph.js`, `src/frontend/poll.js`, `src/blast/preview.js`, `src/run/approval.js`, `src/run/stateMachine.js`, `src/run/budget.js`, `src/run/criticalPath.js`, `src/run/dependencies.js`, `src/run/leadLoop.js`, `src/memory/lessons.js`, `src/memory/index.js`, `src/memory/lessonText.js`, `src/memory/playbook.js`, `src/worker/routingHint.js`, `src/triggers/childIssueUpdated.js`, `src/effects/index.js`, `src/chaos/faults.js`, `src/chaos/counters.js`, `src/dev/devDispatch.js`, `src/watchdog/index.js`, `src/recorder/replay.js`, `src/recorder/fork.js`, `src/recorder/timeline.js`, `src/recorder/graph.js`, `prompts/router.md`, `demo/seed.md`, `demo/seed.json`, `docs/freeze.md`, `docs/DESIGN.md`, `docs/superagent-architecture.md`, `tests/simulation/scenarios.test.mjs`, `tests/simulation/budget.mjs`.
