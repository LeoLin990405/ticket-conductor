# Super-agent architecture for Ticket Conductor

As built on 2026-11-24 (M3). This file describes the lead loop, lessons, flight recorder, and skill briefs as `src/` and `tests/simulation/` run them. The architecture is frozen in [docs/freeze.md](freeze.md). Nothing here adds an entity, a scope, a queue, an attribute, or a step status.

The 2026-11-01 note below the behaviour sections is background only. Where it disagrees with this page, the code wins.

`src/__tests__/superagentArchitectureDoc.test.js` fails `npm test` when a backticked repo path is missing, or when a backticked name that contains a capital letter is not exported from `src/`. Status words, scenario names, and event kinds are backticked as well. They are not exports, and the test does not treat them as exports.

## Lead loop

`planSplit` stores the caller's steps as wave 1. `createRun` writes `run.reviewedThroughWave` as 0 and `run.budget` from `initialRunBudget`. Omitted `step.wave` is stored as 1 (`src/store/storeCore.js`). `waveOf` in `src/run/digest.js` treats a missing wave the same way.

`recomputeRunStatus` in `src/run/stateMachine.js` calls `maybeReviewWave` in `src/run/leadLoop.js` only when every work step is `done`. `workSteps` drops `summarize` and keeps every other worker, including `approval`. A step that is still `queued`, `running`, or `waiting` (a dependency that is not done, or an approval gate) holds the review. The lead does not run during `planning`.

### One decision per wave

`maybeReviewWave` reads `run.reviewedThroughWave`. When that integer is already greater than or equal to the finished wave, it does not decide again. It finishes a stored `stop`, or retries a stored `spawn` whose next-wave rows are missing. An `ask` stays paused until `resumeAwaitingRun`.

The claim is a compare-and-swap on that integer, not on `run.updatedAt`. A new run's first review of wave 1 conditions on expectedReviewedWave 0, because `createRun` stored 0. A row whose value is not an integer (none of the current writes) claims with the run's expected status instead. The loser of the claim returns the stored run and does not spawn.

### What the lead is allowed to decide

`decideLead` asks `completeText` in `src/worker/llm.js`, then falls back to `deterministicDecision`. The model is skipped when the dependency bag's allowLeadLlm flag is false. `resolveDependencies` in `src/run/dependencies.js` leaves the flag on unless the caller turns it off. `childIssueUpdated` always turns it off: that invocation is too short for a model call. A disabled or empty model, JSON that is not `spawn`, `stop`, or `ask`, or a `spawn` with no usable step, also uses the rules.

`buildLeadUserPrompt` sends the goal and each digest inside the same untrusted fence the workers use. It does not include the full step output. The reply is one JSON object: an action, a why, and optional steps.

`deterministicDecision` reads `collectSignals` on the finished wave:

- `output.askHuman`, or the phrases "needs approval", "ask a human", or "needs a decision" in `output.summary` or `output.result`, chooses `ask`.
- `output.followUps` whose worker type is one the lead may start, plus the phrases "unknown dependency" (`check-deps`) and "linked bug" (`research`), choose `spawn` when `spawnBudget` is above 0.
- Follow-ups that do not fit choose `ask`.
- A quiet wave chooses `stop`.

Those phrases are matched on the short summary, not on an issue list. Ticket text cannot add `output.followUps` or `output.askHuman`. "Needs approval" in that summary is the `ask` pause. It does not insert an `approval` step. A spawned wave grows a gate only through `gateLeadDrafts`. See [Approval gates](#approval-gates).

Caps live in `src/run/digest.js`. `MAX_WAVES` is 3. `MAX_STEPS` is 8 work steps. `effortScale` reads the goal: small, medium, or large. `spawnBudget` allows 1, 2, or 3 follow-ups for those three, and never more than the room under `MAX_STEPS`. A next wave past `MAX_WAVES` may not spawn. This cap is not `run.budget`. The lead does not call `isWithinRunBudget`, `criticalPathOf`, or `applyBudgetReplan`.

The workers a spawn may name are research, draft-spec, check-deps, test-plan, and risk-review. `summarize` and `approval` are refused. Titles are clipped. Duplicates of the same worker and title are dropped.

### Spawn, stop, ask

`compressWave` builds the digest `maybeReviewWave` stores on `run.ledger`. `DIGEST_BYTE_BUDGET` is 1024 UTF-8 bytes. The ledger value is digests, lastDecision, and resume. Full output stays on the step and on the child issue.

On a successful claim the lead appends `digest_written` and `lead_decision` through `recordEvent` in `src/recorder/log.js`, then posts one Epic comment. `buildWaveReport` starts with `WAVE_REPORT_HEADER` (`[Conductor wave]`). The effect is `comment` with discriminator `wave-report:<wave>`. `previewBlastRadius` lists that comment under omitted template `wave-report`. It is not a scored row on the card.

- `spawn` creates the next wave. Each new step's `step.dependsOn` starts as the finished wave's indexes. `input.waveDigest` is the digest text. `briefForStep` runs after that digest is copied onto `step.dependencyContext`, so the brief quotes the digest rather than the full output. The child issue is the usual createIssue effect with discriminator `child-issue`. A step that is ready is pushed to `step-queue`. Events: `step.queued` and `wave_started`. Before the rows are stored, `maybeReviewWave` calls `gateLeadDrafts` in `src/run/approval.js`. That applies an accepted person lesson, then `applyBlastGate` (`previewBlastRadius` and `gateInsertion`) on the stored steps plus the new drafts. Done steps add no points. A quiet follow-up stays under `BLAST_THRESHOLD` and is stored as decided. A transition of the Epic, or enough new writes to reach the threshold, appends one `approval` step. That gate, and any draft that lists it, is stored `waiting` and is not pushed. `gateLeadDrafts` does not call `applyBudgetReplan`. When the card wants a gate and the run is already at `MAX_STEPS` work steps, this decision becomes `ask` and nothing is stored.
- `stop` sets the run to `done` and the state machine appends the summarize step.
- `ask` sets the run to `awaiting-review`. The report tells the reader the three commands below. The watchdog in `src/watchdog/watchdog.js` does not retry a step while the run is `awaiting-review`.

After the claim, `commitRunBudget` adds the lead's own chat to `run.budget`. The step that just finished already flushed its meter under the same run lock. A meter of zero calls and zero tokens does not write, so a disabled model adds no KVS write. `commitRunBudget` does not change status.

### A person unpauses the run

`resumeAwaitingRun` handles one `awaiting-review` run on the Epic. `childIssueUpdated` calls it when the updated issue is not a step's child. `parseHumanCommand` ignores any comment that contains `WAVE_REPORT_HEADER`, so the wave report cannot unpause the run.

- `conductor stop`, or a transition to a Done-like status (`parseTransitionCommand`: done, closed, resolved, complete, completed), sets the run `done` and appends summarize.
- `conductor continue`, or a transition to In Progress or In Review, spawns the steps stored on the ledger's lastDecision. When the pause was a gate that would not fit, `gateLeadDrafts` stores the ungated drafts: the person already answered, so there is no `approval` step and no second pause.
- `conductor spawn: <worker> | <title>` spawns that one step, still limited to the workers listed above.

The status write is a compare-and-swap on `awaiting-review`, so two replies cannot both spawn. The human reply is a second `lead_decision` whose generator is `human`, with the actor and whether it arrived as a comment or a transition. A continue with no suggestion stops instead of spawning an empty wave.

Simulator: `dag-waves` in `tests/simulation/scenarios.test.mjs` plans three steps, runs the two ready ones together, and asserts a wave-2 spawn with digest context. `approval` in the same file pauses on `ask`, shows the watchdog retrying nothing, then resumes on `conductor continue`. The follow-up's `input.waveDigest` stays inside `DIGEST_BYTE_BUDGET` and does not carry the full output marker. `approval-lead-loop` plans one research step, spawns a draft that transitions the Epic, and holds that draft on an `approval` step until the gate's child moves to Done. Caps for these names are in `tests/simulation/budget.mjs`.

## Skill briefs

A brief is the context a step worker is given. `buildBrief`, `briefForStep`, `fallbackBrief`, and `prepareStepDraft` live in `src/skills/brief.js`. The shape is objective, allowedTools, doneWhen, and budget. `budget.maxRepairAttempts` is always 1. `budget.maxOutputBytes` is clamped between 256 and 2048. `budget.maxToolCalls` defaults from the pack and cannot exceed 20.

`planSplit` calls `prepareStepDraft` after lessons, the blast-radius gate, and `applyBudgetReplan`, and before `createSteps`. A pack attaches `step.skill` and `step.brief`. A worker with no pack is stored unchanged, so a one-off test worker does not need a Markdown file. An object `input` may name fewer tools than the pack, a tighter byte cap, a different objective, or a different done-when line. A tool the pack does not list is dropped. A string `input` does not override the pack.

`briefForStep` always rebuilds. `step.dependsOn` is the graph. A copy inside `input` is not. Up to four `step.dependencyContext` lines are quoted onto the objective (120 characters each). `startRun` keeps a brief `planSplit` already stored, and calls `briefForStep` only when the row has none. That is how an approval gate, which has no pack, receives its brief: no tools, objective "wait for a person", done when a person approves. The step worker does not complete it.

Packs on disk:

- `skills/research.md`, `skills/draft-spec.md`, `skills/check-deps.md`, `skills/summarize.md` — procedure builtin, the existing worker.
- `skills/risk-review.md`, `skills/test-plan.md` — procedure checklist.

`listSkillIndex` returns `name` and `description` only. `loadSkill` and `tryLoadSkill` in `src/skills/library.js` return the body, tools, schema, done-when line, and budget. The directory is scanned on each call (the CONDUCTOR_SKILLS_DIR environment variable if set, otherwise `skills/` next to the module). Forge's bundle does not include that directory unless a file imports it. `src/skills/packs.generated.js` is the copy the loader uses when the directory is missing. A new Markdown file is not in that copy until `scripts/gen-skill-packs.mjs` is run, and a new pack is outside this freeze.

`runSubAgent` in `src/skills/runSubAgent.js` wraps the Jira client. A tool outside `brief.allowedTools`, or a call past `budget.maxToolCalls`, blocks the step. `validateWithOneRepair` in `src/skills/schema.js` repairs a schema failure once. A second failure blocks the step. The short result is `step.output` (at most the byte cap). The full output is the child-issue comment. Summarize is the exception: its stored output keeps the summary and decisions `writeBack` reads, and it has no child of its own.

There is no single wrapper around budget, guard, ledger, and events. Those are separate calls (`commitRunBudget`, `runSubAgent`, `recordEvent`). A project-level skill override on a Confluence page is not built.

Simulator: `brief-tool` refuses searchIssues when the brief's tool list is empty and adds no Jira search. `schema-repair` repairs one invalid risk-review object once, then blocks the step. `dag-waves` asserts each planned brief's objective contains the goal, `budget.maxOutputBytes` is at most 2048, and `budget.maxRepairAttempts` is 1.

## Lessons

Lessons are rows on the `memory` entity, not their own entity. The envelope (votes, status, confidence, tier, scope, validity) sits in the text. Attributes stay the ones in [docs/freeze.md](freeze.md). `GLOBAL_PROJECT_KEY` in `src/memory/lessonText.js` is `__global__`. A global lesson is stored as scope project with that project key.

`planSplit` calls `applyMemoriesToPlan` in `src/memory/lessons.js` before `createRun`, and before the blast gate, the budget merge, and `createSteps`. `gateLeadDrafts` calls it again for a wave the lead is about to store. A prepended `check-deps` is not kept on that wave: shifting indexes would rewrite `step.dependsOn` on rows that already exist. Only a person gate, and the new drafts that point at it, are kept.

Only an accepted lesson with votes at least 1, a scope, no expiry, and keyword overlap with the goal is injected. Proposed, rejected, expired, and zero-vote lessons are not. A project lesson ranks above a global one. The same Epic ranks higher still. Citations stop at `RECALL_BUDGET_BYTES` (1536). The usual change is a leading `check-deps` whose `step.dependsOn` is empty. Later steps shift up by one and gain a dependency on that new step. A plan already at `MAX_PLAN_STEPS` (8) is not grown; the citation is written onto an existing step.

`lessonAsksForPerson` is true when `PERSON_GATE_PATTERN` matches the lesson text: "needs a person", "needs approval", "human approval", or "ask a person". That path does not prepend `check-deps`. It appends one `approval` step and points only the named step at it. Existing indexes do not move. A plan already at 8 steps, or a gate that would cycle, gets the citation and no new step. A failure lesson whose text is "missing access to billing-api" does not match the pattern, so `planSplit` still prepends `check-deps`. On a spawned wave the same failure lesson does not prepend `check-deps` and does not insert a gate. The lead gate's index is the next free index after the new drafts.

`recordFailureLesson` stores a proposed lesson. `reportStep` calls it when a step fails or is blocked. The effect applier and the watchdog call it on their failure and retry paths. Identical text on a live head is a no-op. `acceptLesson` is what makes the next `planSplit` apply it. `rejectLesson` does not delete the row.

When a lesson was applied, `planSplit` calls `recordPlanCitations` and `publishPlanCard`. The Epic comment is enqueued only in that case. Scenario `lessons` expects one comment whose text starts with `[Conductor plan]`. A routine memory recall does not add that comment.

`recall` and `writeBack` live in `src/memory/index.js`. `writeBack` runs from the summarize worker. `recall` is the read behind the recall-memory action. Replay's lesson diff uses `lessonsAt`, not `applyMemoriesToPlan`.

Simulator: `lessons` fails a research step, records one proposed lesson, plans again with no change, then `acceptLesson` makes the next plan start with `check-deps`. The blocked run posts no comment. `approval-lesson` is the person-gate path: research finishes while the draft waits on the lesson's approval step.

## Playbooks

A playbook is the DAG of a run that reached `done`. It is a `memory` fact in `src/memory/playbook.js`, not the `rovo:skill` `conductor-playbook` and not a Confluence page. `MEMORY_TYPES` stays `decision`, `lesson`, `fact`. The name is a slug. `planSplit` reads it from a `playbook` field on the handler payload, or from the line `[Conductor playbook name]` in the goal, and copies that line onto `run.goal`. No manifest input was added.

`savePlaybookFromRun` runs from `maybeReviewWave` when the lead stops, and again when a paused run is marked done. Any status other than `done`, and any goal without the name line, returns before a memory read. The template is titles, worker types, skills, and `step.dependsOn`. The automatic `summarize` step is omitted. Child issue keys, outputs, effect results, and secret-shaped input fields are omitted. A second `done` run with the same name supersedes the old row. Saving the same run twice does not write a second row.

`selectPlaybook` looks at the project memories `planSplit` already loads for `applyMemoriesToPlan`. An explicit name wins. Otherwise one live row whose stored goal is exactly this goal is reused. Two names for one goal are not reused. A miss, an expired validity time, or a template `parsePlanSteps` rejects keeps the caller's steps. The seed still goes through `applyMemoriesToPlan`, `applyBlastGate`, and `applyBudgetReplan`. `isHiddenFromRecall` skips the fact so it is not pasted into a step as a citation and recall does not return the JSON. Plan time does not enqueue a Jira write for the template.

Simulator: `playbook-reuse`.

## Flight recorder

The log is the `event` entity. `recordEvent` assigns the next `seq`. The key is the run id plus that seq. `replayRun` and `forkRun` are the Rovo actions `replay-run` and `fork-run`. They are not tools on the handoff agent or on MCP.

### Replay

`replayRun` in `src/recorder/replay.js` is a dry run. The result has `dryRun: true` and `duplicateWrites: 0`. It does not call `enqueueEffect`, does not update the step, and does not append an event. The workers it re-executes are research, draft-spec, and check-deps, with the model forced off. Summarize is skipped so write-back cannot run. An approval gate and a checklist skill are skipped as "no deterministic worker".

Each proposed effect is looked up with `requestKeyFor`. `coalesceCommentEffects` folds a batched comment onto the key the applier stored before that lookup. `lookupAppliedEffect` and `lookupJournal` treat an applied effect, or a journal event whose phase is `applied`, as `already-applied-skipped`. wouldWrite is false. `stepResultKey` is the journal key for a step result (the run id, the step id, and the attempt).

Lessons are read with `lessonsAt` at `run.createdAt` and at now. The private comparison inside `replayRun` lists newer accepted lessons and the plan change they would make: a leading `check-deps` when the plan has room and no check-deps yet, otherwise a citation on the existing one. It does not call `applyMemoriesToPlan` and it does not write the plan. Replay also does not call `maybeReviewWave`. The lead's `digest_written`, `lead_decision`, and `wave_started` rows are just events on the log.

### Fork

`forkRun` in `src/recorder/fork.js` copies a prefix onto a new run and reruns the rest. `selectForkSets` and `downstreamIdxs` in `src/recorder/graph.js` define the rest: the transitive `step.dependsOn` dependents of step N. An empty `step.dependsOn` means the step starts with the run, not "every later index". An input edit reruns N as well and stops the copied log before N. Summarize is not copied; the state machine appends a fresh one when the fork finishes.

Copied steps are stored `done` with the original output and child issue. Their effects are not enqueued. The new run stores `run.forkedFromRunId` and `run.forkedFromStepIdx`. The original run gains one `run.forked` event and is otherwise unchanged. `startRun` on the fork skips steps that are already `done`, so the copied prefix does not get a second child issue.

### Stall replan

`buildPartialReplan` in `src/recorder/replan.js` runs when the watchdog's `step.stallCount` reaches `STALL_REPLAN_THRESHOLD` (2). The event kind is `replan`. The payload is a revised tail (the stalled step and its downstream steps). The live step input is not rewritten, and this function does not call a model or Jira. It is not `applyBudgetReplan`, and it is not a lead decision. `EVENT_KINDS` in `src/store/types.js` includes `replan`, `wave_started`, `lead_decision`, and `digest_written`. It does not include a blast-preview kind or an undo kind. `journalDetail` in `src/blast/preview.js` can build a small card summary; nothing in the lead or the recorder calls it.

Simulator: `recorder` replays a finished run with duplicateWrites 0 and no new Jira write, then forks at step 0. The copied research step keeps its child. The draft is the only new child.

## Where the later features meet the lead

Blast-radius preview, approval gates, the run budget, the critical path, and the chaos counters are in the simulator. They do not all run inside `maybeReviewWave`. This section is the boundary.

### Blast radius

`previewBlastRadius` in `src/blast/preview.js` builds the card from steps the caller already holds. It does not read KVS and it does not call Jira. The card is not stored.

`planSplit` calls `applyBlastGate` in `src/run/approval.js` after `applyMemoriesToPlan` and before `applyBudgetReplan`. `applyBlastGate` gives the preview temporary step ids, calls `gateInsertion`, then drops those ids so `createSteps` can mint real ones. `gateInsertion` appends one `approval` step titled "Approve blast radius" when `gate.insert` is set and `gate.fits` is true. `BLAST_THRESHOLD` is 5. An external transition or field edit also trips the insert. `gate.fits` is false when the plan is already at 8 work steps; the steps come back unchanged and the card is still the warning. Steps named in `gate.waitFor` gain the new index on `step.dependsOn`. A step that is not in that list does not. An approval step already in the plan makes `gate.insert` false, so a lesson gate is not doubled.

`planSplit` then recomputes `previewBlastRadius` from the stored rows and returns it. `startRun` computes it again before the first createIssue effect and attaches it to the object it returns. A second dispatch is a no-op and has no card. `getRunStatus` recomputes from the steps it already loaded.

`maybeReviewWave` calls `gateLeadDrafts` before it claims a `spawn`, and again when a stored spawn still has no next-wave rows. `gateLeadDrafts` calls `applyBlastGate`, which is `previewBlastRadius` then `gateInsertion`, on the stored steps plus the new drafts. Done steps are in that list and add no points, so a follow-up with no transition stays under `BLAST_THRESHOLD`. The comment on `gateInsertion` that names a spawned wave is this path. The lead still does not call `applyBudgetReplan`, and it does not enqueue undo.

Undo is `planCompensations` and `enqueueCompensations`. The kinds are closeIssue, recordRemovedComment, and restoreStatus, on the existing effect queue. The lead does not enqueue them. closeIssue transitions the child to Done and adds the rollback label. It does not delete the issue.

`blast-preview` plans, asserts no Jira mutation, dispatches, drains, and pairs the card with the fake Jira log. The wave report is the omitted row. `blast-undo` finishes a plan that inserts a gate (the draft transitions the Epic, which scores past `BLAST_THRESHOLD`), approves that gate, undoes the run, and checks the board against the seed.

### Approval gates

An approval gate is a normal step whose worker type is `approval`. `isApprovalGate` is that check. No new status and no new queue.

`startRun` creates the gate's child with discriminator `child-issue` and stores the step `waiting`. It does not push `step-queue`. The release path in `src/run/stateMachine.js` does not release a gate when some other step finishes. The watchdog does not scan `waiting`. If a gate is left `queued` or `running`, the watchdog parks it back to `waiting` without incrementing the attempt and without a push.

`approveGate` reports the gate `done` through `reportStep`, which releases dependents. The stored output is `gateApprovalOutput`: `approved`, an actor, a note, and generator `human`. A second call, once the gate is `done`, returns `duplicate` and does not release dependents again. `childIssueUpdated` calls `approveGate` when the gate's child moves to a Done-like status. A non-approval child still gets a bare `done`. A direct `approveGate` call is the in-process stand-in used when a test does not move the issue.

The lead and the gate meet in three places, and they are different:

- A waiting gate is a work step, so `maybeReviewWave` does not run until `approveGate` has marked it `done`.
- `collectSignals` choosing `ask` sets `awaiting-review`. That pause is not an `approval` step, and the spawn list cannot name `approval`.
- `gateLeadDrafts` inserts one `approval` step on a spawned wave when an accepted lesson says the new step needs a person, or when `previewBlastRadius` scores the new writes at `BLAST_THRESHOLD` or more and `gate.fits` is true. The gate's child is still created. Dependents stay `waiting` until `approveGate` or the child-issue Done trigger. When `gate.fits` is false, the lead chooses `ask` instead of a ninth work step. `conductor continue` then stores the ungated drafts.

`approval-gate` lets research finish while the draft waits on a caller-supplied gate. The watchdog scans nothing, then `approveGate` lets the draft finish. `approval-blast` is the score path: five steps become six, every original step depends on the gate, and no worker runs. `approval-lesson` is the person-lesson path. `approval-trigger` moves the gate's child to Done and checks that a second delivery does not queue the draft again. `approval` is the lead's `ask` pause, not a gate. `approval-lead-loop` is the spawned-wave path: one research step, then a draft that transitions the Epic, held until that gate's child moves to Done. A second transition does not queue the draft again.

### Run budget and critical path

`initialRunBudget` in `src/run/budget.js` sets `budget.maxSteps` from `RUN_MAX_STEPS` (8), `budget.maxModelCalls` from `RUN_MAX_MODEL_CALLS` (8 steps times 3 attempts, plus `MAX_WAVES`, plus one summarize call), and `budget.wallClockMs` from `RUN_WALL_CLOCK_MS` (8 times `STEP_DEADLINE_MS`, 12 minutes). Usage counters start at zero. `budget.startedAt` is the clock `createRun` passes in. `run.budget` is the existing `any` attribute. The critical path is not written onto it.

`isWithinRunBudget` is a read. A false result does not block the run and does not merge steps. The lead does not call it. Going over a cap does not change status.

`countAddedWorkSteps` counts a new batch against `budget.maxSteps`. Summarize does not count. An approval gate does. `commitRunBudget` is the model-call write. The step worker flushes under the run lock. The lead flushes its own meter after the wave claim, as described above. There is no run-level token cap. Tokens are recorded. The limit that stops a single chat is the maxTokens argument on `completeText`.

`criticalPathOf` and `scheduleFor` in `src/run/criticalPath.js` run on steps the caller already holds. Duration is `STEP_DEADLINE_MS` unless the step or its `input` carries a positive integer `input.durationMs`. Summarize contributes nothing and is omitted. A done step contributes nothing. A waiting approval gate stays on the path. A running step with no specific duration uses the time left until `step.deadlineAt`. `scheduleFor` returns the path, an ETA (`eta.remainingMs`, `eta.finishAt`), and a budget outlook. Outlook reasons are `wall-clock`, `steps`, and `model-calls`. Equal to a cap is still inside, so eight serial default steps are not merged.

`planSplit` calls `applyBudgetReplan` once, after lessons and the blast gate, before `prepareStepDraft`. One call joins one cheap pair or joins nothing. Cheap means a planned duration of at most 12 minutes, and the step is not approval, summarize, running, done, failed, or blocked. The pair prefers a shorter critical path, then the same worker type, then a direct `step.dependsOn` edge, then the lower indexes. The merged step keeps the upstream worker type. Its duration is the longer of the two, not the sum. Indexes come back as 0..n-1. Reasons are `REPLAN_WITHIN_BUDGET`, `REPLAN_MERGED`, `REPLAN_MERGED_STILL_OVER`, `REPLAN_NO_PAIR`, and `REPLAN_NO_HELP`. A plan that fits does not change the `plan.created` event. A merge adds `detail.budgetReplan` on that same event. It does not append kind `replan`.

The lead does not merge. Spawned steps are created after the plan is stored, and `step.dependsOn` is not patched on an existing row. `getRunStatus` calls `scheduleFor` for the caller. It does not write the path back.

`run-budget` plans, dispatches, and checks the stored counters, including a disabled model that does not count. `critical-path` checks the ETA against the simulator clock, then a chain past `budget.wallClockMs` that merges one cheap pair and stays `planning`.

### Chaos and self-heal

`injectFault` in `src/chaos/faults.js` arms one of `FAULT_TYPES`: `kill-worker`, `duplicate-effect`, or `jira-429`, for one run. The armed faults and the fired ones are stored on the run they are for, in `run.budget.chaos` (`updateChaosState` in `src/chaos/state.js`), so the step worker, the effect applier and the watchdog, which are other Forge functions than the webtrigger, see them. Until 2026-12-09 the schedule was process memory (docs/chaos-proof.md). `getRunStatus` returns only the three counters. `isFaultInjectionEnabled` is true only for `CONDUCTOR_FAULT_INJECTION=simulation` together with `CONDUCTOR_SIMULATION=1` (or `true`), or for `CONDUCTOR_FAULT_INJECTION=development` together with `CONDUCTOR_APP_ENV=development`. An app env of production, staging, or prod stays closed.

Counters are stored on `run.budget` as chaos with injected, healed, and `chaos.duplicateWrites`, next to the `armed` and `fired` lists (`src/chaos/state.js`). The object is omitted until a fault is armed, and only while the gate is open. `readChaosCounters` returns zeros when the key is absent. `injected` is a fault that fired. `healed` is the matching recovery: `recordKillHealed` when the watchdog retries a killed step, the applier dropping a duplicate request key, or the retry that applies after an injected 429. `chaos.duplicateWrites` counts a Jira mutation that completed twice for one request key. The duplicate-effect path is supposed to leave it at 0.

`maybeReviewWave` does not read or write these counters. The contact is indirect. A kill leaves the step `running` and queues no effect, so the wave is not finished and the lead does not review. The watchdog retry is what moves the step. That retry calls `recordKillHealed`, which heals the kill when the run's `fired` list has one for that step, appends `step.retried` and `watchdog.self-heal`, and at `STALL_REPLAN_THRESHOLD` appends `replan` via `buildPartialReplan`. The proposal on that event does not by itself change the lead's next `spawn`, `stop`, or `ask`. The retried step still has to finish.

`chaos-counters` is one duplicate and one heal. `chaos-proof` arms all three faults on one research step and finishes with injected 3, healed 3, and duplicateWrites 0.

## Not built

These are named so a later edit does not describe them as present.

- There is no withHarness middleware. Budget, the tool guard, the ledger, and the event log are separate calls.
- Skills are not loaded from a Confluence page.
- There is no shell sandbox. `replayRun` is a dry run. `previewBlastRadius` is a card. Neither executes untrusted code.
- `journalDetail` is not wired to the log. `EVENT_KINDS` has no blast-preview kind and no undo kind.
- The names setFields and restoreFields are not in `EFFECT_KINDS`. The card can mention a field edit. The applier does not run those kinds.
- `rovo:agentConnector` is not a module. The handoff agent calls `planSplit`, `dispatchRun`, `getRunStatus`, and `recallMemory`. It does not join `maybeReviewWave`.
- Nothing stops the lead because `budget.usedTokens` passed a run-level cap. `isWithinRunBudget` does not look at tokens.

## Design sources

Written 2026-11-01 as a mapping onto DeerFlow 2.0, TRAE, Anthropic's multi-agent research system, and Manus. The behaviour sections above are the part of that mapping that shipped.

What shipped is a restricted lead (`maybeReviewWave`) that spawns sub-agents with a brief (`buildBrief`) and a digest (`compressWave`), two memory tiers (project or global lessons plus `run.ledger`), and a staged effect log (`replayRun`). What did not ship is listed under [Not built](#not-built). Package numbers in [docs/TASKS.md](TASKS.md): lessons are WP12, the lead loop is WP14, skill briefs are WP15. The demo script for the lead is [docs/wp14-demo.md](wp14-demo.md). The recorder write-up is [docs/flight-recorder.md](flight-recorder.md).

Primary sources, paraphrased, not a behaviour spec:

- DeerFlow 2.0: a lead agent, sub-agents with scoped context, skills loaded on demand. https://github.com/bytedance/deer-flow/
- TRAE: a global assistant and a project assistant. The person hears a report and decides. https://docs.trae.ai/ide/subagents
- Anthropic, "How we built our multi-agent research system": an orchestrator, effort scaled to the query, results kept outside the lead's context. https://www.anthropic.com/engineering/multi-agent-research-system
- Manus, context engineering: stable prefixes, compact external memory. https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus
- OpenAI Agents SDK handoffs: a typed handoff tool. Forge has no equivalent connector. The human pause and the approval step are the handoffs this app actually runs. https://openai.github.io/openai-agents-python/handoffs/
