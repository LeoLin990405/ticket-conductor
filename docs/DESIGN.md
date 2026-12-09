# Ticket Conductor — Design (as built, 2026-11-24)

> **中文摘要**：Ticket Conductor 是 Codegeist 2026 参赛作品。受限的 Router（`rovo:agent`）只受理和入队；每个子任务是一张 Jira 子工单，Forge 里有 run、step、effect、memory、event 五类记录；Worker 是异步队列消费者（最长 900 秒）；Jira 写操作走按 request key 去重的 effects 队列。已在模拟器里跑通的行为：爆炸半径预览与补偿撤销、审批门作为 DAG 节点（计划插入、lead 波次的 `gateLeadDrafts`、子工单流转审批）、运行预算与关键路径 ETA、混沌自愈。十一月只做架构、文档和模拟测试，不跑真实 Jira 或 Rovo，CONDUCTOR_LLM=off。截止：2026-12-22 12:00 PT。

This note describes the code `src/` and `tests/simulation/` run. The attribute lists, scopes, queues, and module keys are [docs/freeze.md](freeze.md). The lead loop, lessons, flight recorder, and skill briefs are [docs/superagent-architecture.md](superagent-architecture.md). Where an older paragraph in this file disagrees with those two, or with the code, the code wins. Nothing here adds an entity, a scope, a queue, an attribute, or a step status. Sections 2.7 and 2.8 are the panel poll and the Jira assignee hint that landed after the 2026-11-11 manifest review in section 4. Playbooks are already in section 2.6.

`src/__tests__/designDoc.test.js` fails `npm test` when a backticked repo path in this file is missing, or when a backticked name that contains a capital letter is not exported from `src/`. Status words, scenario names, and field paths are backticked as well. They are not exports, and the test does not treat them as exports.

## 1. Goals and non-goals

Goals, demoable from the simulator:

1. A caller asks for a plan. `planSplit` stores 1–8 work steps and returns a blast-radius card. It does not write to Jira.
2. `dispatchRun` calls `startRun`. Each step gets one child issue. Ready steps run on `step-queue`. A step whose `step.dependsOn` is not done stays `waiting`.
3. The issue panel shows the run, the card from `panelModel`, and the chaos line from `chaosSummary` once a counter has moved. `nextPollDelayMs` refreshes a `running` or `awaiting-review` run. A lozenge hover is `stepWhy` or `runWhy`.
4. The watchdog retries a stuck `queued` or `running` step. A duplicate effect key does not apply twice.
5. On `done`, the summarize worker writes a summary and decisions. A later `planSplit` can apply an accepted lesson, or reuse a named playbook fact from a finished run (`savePlaybookFromRun`, `selectPlaybook`).

Non-goals for the contest: Marketplace publishing, a Teamwork Graph client (a graph read or a graph write needs new scopes and a reinstall), a lesson entity, deleting an issue, production or staging deploys, and a paid external LLM. The research assignee hint in section 2.8 is the Jira search the worker already runs. `CONDUCTOR_LLM=off` stays set except the recording window in [docs/milestones.md](milestones.md).

## 2. Architecture

```mermaid
flowchart TD
  U[Caller: Rovo action or simulator] --> A[planSplit / dispatchRun / getRunStatus]
  A --> S[(Custom Entity Store: run step effect memory event)]
  A --> Q[(step-queue)]
  Q --> W[stepWorker]
  W --> EQ[(effect-queue)]
  EQ --> E[effectApplier]
  E --> J[Jira: create comment transition close restore]
  J --> TR[childIssueUpdated]
  TR --> S
  WD[watchdog fiveMinute] --> S
  WD --> Q
  S --> UI[UI Kit issue panel]
```

`src/index.js` only re-exports. The directory map is in [docs/freeze.md](freeze.md).

### 2.1 Router

`conductor-router` and `conductor-playbook` may call seven actions: `plan-split`, `dispatch-run`, `get-run-status`, `recall-memory`, `record-decision`, `replay-run`, `fork-run`. `conductor-handoff`, `conductor-tools`, and `rovo:mcp` (`conductor-mcp`) may call the first four. Actions validate, write storage, enqueue, and return. They do not mutate Jira. The action limit is 55 seconds. Long work is the queue consumer, with timeoutSeconds 900.

The caller's model produces the plan and passes it to `planSplit` as stepsJson. Workers call the Forge LLM only from `step-worker`, and only when the flag in `src/worker/llm.js` is not off.

### 2.2 Ticket

Each plan step is one Jira child issue plus a `step` row. Jira is what a person sees. The entity store is the machine state. An approval gate is the same shape: one child, one step, worker type `approval`.

### 2.3 Workers

`stepWorkerHandler` consumes `step-queue`. One message is `{runId, stepId, attempt}`. A stale attempt (the message attempt is older than the step) exits without effects.

Built-in types in `src/worker/workerTypes.js`: `research`, `draft-spec`, `check-deps`, `summarize`. `risk-review` and `test-plan` are checklist skills on that same consumer. `approval` is registered so a plan may name it. `startRun` creates its child and leaves the step `waiting`. It does not push `step-queue`.

A step deadline is 12 minutes. With `CONDUCTOR_LLM=off`, a worker uses its template. A disabled or missing model does not increment `budget.usedModelCalls`.

### 2.4 Effects

Every Jira mutation is an effect. The request key is `sha256(runId|stepId|kind|discriminator)`. `enqueueEffect` writes the row when the key is absent, then pushes `{requestKey}` to `effect-queue`. A second enqueue with the same key does not push.

`EFFECT_KINDS` in `src/store/types.js` is createIssue, comment, transition, closeIssue, recordRemovedComment, and restoreStatus. The names setFields and restoreFields are not in that list. The blast card can name a field edit. The applier does not run it.

`EFFECT_STATUSES` is `pending`, `applying`, `applied`, `retrying`, `failed`. Up to 5 tries. Backoff is 5, 10, 20, 40 seconds, capped at 900. A Jira 429 with `Retry-After` waits that long instead, still capped at 900. A compensation whose payload.dependsOnKeys are not yet `applied` is re-pushed without spending a try.

Several comments for the same child, returned by one step, become one effect. The discriminator is `batch:` plus the part names sorted. Epic comments are not folded.

### 2.5 Watchdog

The scheduledTrigger key is `watchdog`, interval fiveMinute, function `watchdogHandler`. The KVS key `tc-watchdog-gate` holds `{activeUntil}`. The trigger returns when that window is closed. While a run is active (2 hours from the last mark) a scan runs on the 15-minute tick.

`findStuckSteps` queries `queued` and `running` only. A `waiting` step, including an approval gate, is not retried. The watchdog does not fail steps while the run is `awaiting-review`. The worker still claims every step for 12 minutes (`deadlineFor`). `watchdogRetryDelayMs` is the deadline written on a retry. Every built-in worker type, and any unknown skill name, uses that same 12 minutes as the base. The first retry waits 12 minutes. The next waits 24, then 48, which is the cap (`MAX_WATCHDOG_RETRY_MS`). `watchdogHandler` passes `Math.random`, and the delay is shortened by up to 10 percent (`WATCHDOG_JITTER_RATIO`). It is never longer than the backoff. The simulator draws 0, so the first retry stays exactly 12 minutes and the KVS totals do not move. Attempt 3 fails the step, blocks the run, and posts one deduped Epic comment. The comment's `Reason:` line is `watchdogBlockedReason`: the worker type, the title, and whether the deadline passed or the step stayed queued for more than 10 minutes. That sentence is also step.error.message, with code WATCHDOG_ATTEMPTS_EXHAUSTED. Effects stuck in `pending` or `retrying` are re-pushed. Effect retries stay at 5, 10, 20, and 40 seconds. A 429 with `Retry-After` still replaces that delay. Effect backoff has no jitter, because the throughput scenario locks those seconds.

### 2.6 Run memory

On run `done`, the summarize worker calls `writeBack`. That stores memory rows and enqueues one Epic comment whose text starts with `[Conductor memory]`. The category attribute is memType (`decision`, `lesson`, `fact`). Callers may pass type. The store writes memType.

`planSplit` calls `applyMemoriesToPlan` before it stores steps. Only an accepted lesson with votes at least 1 and keyword overlap changes the plan. Recall returns accepted lessons inside 1536 bytes. The lead loop is specified in [docs/superagent-architecture.md](superagent-architecture.md).

A finished run can also leave a playbook. That is a `memory` fact, not the supervisor skill `conductor-playbook`, and not a Confluence page. `planSplit` reads an explicit slug from `playbook` on the handler payload or from a line `[Conductor playbook name]` in the goal, and stores that line on `run.goal`. `savePlaybookFromRun` runs only when the run status is `done` and that line is present. The text after `[Conductor playbook]` is the step titles, worker types, skills, and `step.dependsOn` edges. Child issue keys, outputs, and effect results are left out. A later `planSplit` calls `selectPlaybook` on the project memories it was already going to load. A hit seeds the plan, then `applyMemoriesToPlan`, `applyBlastGate`, and `applyBudgetReplan` still run. A miss, an expired row, or a template that fails those checks keeps the caller's steps. A second plan that stays in `planning` does not write another fact. The same name on a newer `done` run supersedes the old row. Scenario `playbook-reuse`.

### 2.7 Panel poll, layout, and hover

Optimisation item 1. The code is `src/frontend/poll.js`, `src/frontend/graph.js`, `src/frontend/status.js`, and `src/frontend/index.jsx`. No new resolver, no new KVS query, and no write.

`nextPollDelayMs` is the wait. `isRunning` is true for `running` and `awaiting-review`. Those start at `POLL_MIN_MS` (2 seconds) and double up to `POLL_MAX_MS` (30 seconds) while `pollSnapshot` is unchanged. The fingerprint is the run id and status, `runWhy`, each step's status, attempt, child key, and `stepWhy`, the effect statuses, and how many flight-recorder events there are. The lozenge colour is not a separate field in that fingerprint. A refresh that leaves those values unchanged doubles the wait. A status change, a step attempt, a lesson line, or an effect status starts the wait at 2 seconds again. A failed load backs off, and that backoff does not shorten a wait already in use. `done`, `blocked`, `failed`, `planning`, and an Epic with no run return null, and the timer stops. `planning` stays on Refresh. The next load that sees `running` starts the timer. The panel still loads through `loadRunsForIssue` and `loadRun`.

`layoutDependencyGraph` orders rows by depth, then `idx`. Depth is the longest dependency chain above the step. Wave, status, and the hover reason are not sort keys. `summarize` stays off the graph.

`statusLozenge` maps the twelve stored run, step, and effect statuses onto UI Kit's six lozenge colours, in pairs. `planning` and `queued` are `default`. `waiting` and `pending` are `new`. `running` and `applying` are `inprogress`. `awaiting-review` and `retrying` are `moved`. `blocked` and `failed` are `removed`. `done` and `applied` are `success`. The label is a plain word for the status, so two statuses that share a colour still read differently. Most labels are the status name. `applying` reads Writing, `applied` reads Written, and `awaiting-review` reads Needs your input.

The run lozenge, the step-table lozenge, and the graph lozenge use Tooltip from `@forge/react` when the reason string is non-empty. The run text is `runWhy` (the lead pause). The step and graph text is `stepWhy` (a blocked or failed reason, a waiting gate, a watchdog retry, or a lesson citation). Both are clipped to 180 characters. An empty reason leaves the lozenge unwrapped.

### 2.8 Research assignee hint

A spike of novelty #8 that stays on the frozen scopes. `routingHintFromIssues` in `src/worker/routingHint.js` runs inside the research worker, after the Jira search that worker already performs with `read:jira-work`. The extra fields are `JIRA_ROUTING_FIELDS` (assignee, reporter, components). The most frequent assignee wins. A reporter is used when the search named no assignee. A component name with no person returns null. The stored object has source `jira-work`. It is written on `step.output.routingHint` only when a person was named, so a search that names nobody does not grow the row. The issue list on that output drops those routing fields and keeps the shape the comment already used.

`publicRoutingHint` checks that shape. `publicStatusStep` copies a valid hint onto the step `getRunStatus` already returns, and omits the key otherwise. The panel prints `routingHintCopy`. That string is `routingHintSentence`: "Likely owner" for an assignee, and "Likely prior contributor" for a reporter. The research comment gains the same sentence inside the comment this worker already enqueues (`research-comment`). Nothing is assigned. No effect kind is added. This function does not call the Teamwork Graph API. Scenario `routing-hint` in `tests/simulation/scenarios.test.mjs`. The measured totals in `tests/simulation/budget.mjs` are 195,666 reads (cap 226,000) and 66,052 writes (cap 76,000).

## 3. Data model

Five entities. Attribute names, types, and indexes are the tables in [docs/freeze.md](freeze.md), and the same block in `manifest.yml` and `src/store/entities.manifest.yml`. This section is the behaviour those attributes carry. It does not add a field.

**Run status** (`RUN_STATUSES`): `planning`, `running`, `blocked`, `done`, `failed`, `awaiting-review`.

**Step status** (`STEP_STATUSES`): `queued`, `waiting`, `running`, `done`, `failed`, `blocked`. `waiting` is a dependency that is not done, or an approval gate.

**Effect status and kinds:** section 2.4.

**Event kinds** (`EVENT_KINDS`): `plan.created`, `step.queued`, `step.started`, `step.succeeded`, `step.failed`, `step.retried`, `watchdog.self-heal`, `effect.written`, `memory.written`, `replan`, `run.forked`, `wave_started`, `lead_decision`, `digest_written`. There is no `blast.previewed` and no `run.undone`. `journalDetail` in `src/blast/preview.js` can build a small card summary. Nothing in the recorder appends it. An older proposal in [docs/blast-radius.md](blast-radius.md) named those two event kinds. They were not added. Do not add them.

`run.budget` is one `any` value: the caps and the counters in section 9, and optionally `chaos` and `effects.deduped`. The critical path, the ETA, and the blast card are not stored. `run.ledger` holds digests, the last lead decision, and resume. `run.reviewedThroughWave` is the integer the lead compare-and-swaps.

One stored value is capped at 64 KiB by the store. Queried timestamps are `float` because a Forge integer cannot hold epoch milliseconds. The entity key is not an attribute: writing runId on a run, stepId on a step, requestKey on an effect, or memId on a memory returns 422.

KVS keys the code writes:

- `tc-watchdog-gate`, the watchdog window in `src/watchdog/gate.js`.
- `tc-await:<epicKey>`, one plain key from the production dependency bag in `src/run/dependencies.js`, so a reply on a paused Epic can find the run. A test that injects its own store does not write it.

`lock:run:<runId>` and `idem:dispatch:<epicKey>:<hash(goal)>` are not written. Dispatch dedupe is `startRun`: a run that has left `planning` is returned as it is, and no second createIssue is enqueued. Optimistic updates use expectedUpdatedAt on the run row. The in-process lock is `withLock` in `src/run/locks.js`, keyed `run:<runId>` or `step:<stepId>`. It is not a KVS key. Effect idempotency is the request key.

## 4. Manifest

Reviewed `manifest.yml` against [docs/freeze.md](freeze.md) on 2026-11-11, at main `1d8222b` (PR #65). Scopes, queue names, action keys and verbs, the other module keys, the function keys, the runtime (`nodejs24.x`, 256 MB, `arm64`), the app id `ari:cloud:ecosystem::app/bbd7f9e4-8fb6-4ce8-a3c4-98713e48dafd`, storage classification `ugc`, and the five entities with their attributes, types, and indexes match that note. `src/__tests__/architectureFreeze.test.js` is the same comparison in `npm test`, including `src/store/entities.manifest.yml`. This edit does not change the manifest.

Scopes are `read:jira-work`, `write:jira-work`, `storage:app`, and `search:confluence`. There is no `read:jira-user` and no `read:confluence-content.all`. There is no delete-issue scope. There is no `jira:projectPage` and no `rovo:agentConnector`.

| Module | Key | What the code uses it for |
|---|---|---|
| `llm` | `conductor-llm` | Family `claude`. Called from `step-worker`, not from an action. |
| `rovo:agent` | `conductor-router` | Prompt `prompts/router.md`. All seven actions. |
| `rovo:agent` | `conductor-handoff` | The second agent. The four tools. It does not write to Jira. |
| `rovo:skill` | `conductor-playbook` | Supervisor skill. All seven actions. |
| `rovo:skill` | `conductor-tools` | The reusable four. |
| `rovo:mcp` | `conductor-mcp` | The same four. External clients stay an admin choice. |
| `action` | the seven keys in section 2.1 | Handlers in `src/actions/index.js` and `src/recorder/`. |
| `consumer` | `step-worker`, `effect-applier` | Queues `step-queue` and `effect-queue`. |
| scheduledTrigger | `watchdog` | fiveMinute. |
| `trigger` | `child-issue-updated` | `avi:jira:updated:issue` and `avi:jira:commented:issue`, with ignoreSelf true. |
| `jira:issuePanel` | `run-panel` | UI Kit, title "Conductor run", resolver `panelResolver`. |
| `webtrigger` | `dev-dispatch` | `devDispatchWebtrigger`. Fault injection returns without planning. |

## 5. Platform limits the app is built against

These are published Forge limits, not measurements from this repo. The KVS budgets the simulator enforces are in `tests/simulation/budget.mjs`.

| Item | Limit | Source |
|---|---|---|
| Regular function / UI resolver | 25 s | https://developer.atlassian.com/platform/forge/limits-invocation/ |
| Web trigger / action | 55 s | same |
| Async event consumer and scheduled trigger | 55 s default, up to 900 s via timeoutSeconds | same |
| KVS / Entity Store value | 240 KiB platform, 64 KiB rejected by this store | https://developer.atlassian.com/platform/forge/limits-kvs-ce/ |
| `rovo:mcp` | Preview, one per app | https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/ |

## 6. Decisions from the week-1 spikes

The questions in the 2026-11-01 draft are closed. Evidence is [docs/spikes/WP0-REPORT.md](spikes/WP0-REPORT.md). What shipped is the manifest above.

| # | Decision in the code |
|---|---|
| Q1 | `@forge/llm` is a real API, and `llm:conductor-llm` is in the manifest. Workers call it from the step consumer. `CONDUCTOR_LLM=off` forces the template. There is no external fetch and no paid model in November. |
| Q2 | There is no agent-to-agent connector. Workers are queue consumers in this app. The handoff agent calls `planSplit`, `dispatchRun`, `getRunStatus`, and `recallMemory`. |
| Q3 | `rovo:skill` tools are same-app action keys. `conductor-mcp` is the one `rovo:mcp` module. |
| Q4 | The store is the Custom Entity Store. Forge SQL is not used. Timestamps are `float`. |

## 7. Blast-radius preview and compensating undo

Novelty #4. The card is computed. It is not an entity and it is not a Jira write.

`previewBlastRadius` in `src/blast/preview.js` takes a run and the steps the caller already holds. It does not read KVS and it does not call Jira. Each step that is not `done` contributes a createIssue (discriminator `child-issue` on the real effect; the card labels the template). A worker with a comment template contributes a child comment. `input.transitionTo` contributes a `transition`. `input.fields` contributes a field-edit row the applier will not run. A non-empty plan card adds the Epic citation comment. A plan with any step adds the memory comment as `if-done`. The wave report, the watchdog failure note, and the summarize child comment are listed under omitted templates, not as scored rows.

`BLAST_THRESHOLD` is 5. Certain child issues add 1. A transition or a field edit adds `BLAST_EXTERNAL_POINTS` (4) and sets `risk.external` when the target is an epic or some other issue this run did not create. `risk.exceeds` is true at the threshold or when that external write is present. `gate.insert` follows `risk.exceeds`, unless an approval step is already open, in which case `gate.insert` is false so a second gate is not added. `gate.fits` is false when `workSteps` is already at `MAX_STEPS` (8). `gate.waitFor` is the step indexes that should depend on the new gate: every new child when the score met the threshold, and the step that owns an external write. `BLAST_CARD_BUDGET` is 20 KiB. card.overBudget is set when the JSON is larger. The budget exists so a later change cannot paste comment bodies into the panel payload.

Who computes the card:

- `planSplit` calls `applyBlastGate` before `createSteps`, then calls `previewBlastRadius` again on the stored rows and returns that object. The returned card is not written.
- `startRun` calls `previewBlastRadius` after it has loaded the steps and before the first createIssue. It attaches the card to the object it returns. A second `startRun`, once the run is not `planning`, returns the stored run and does not rebuild the card. `dispatchRun` copies the card onto its result only when that field is present.
- `getRunStatus` recomputes from the steps it already loaded.
- `loadRun` in `src/resolvers/panelData.js` recomputes and passes the card through `panelModel`. The panel renders that model. No extra query.

`applyBlastGate` gives each draft a temporary step id of `preview-<index>`, calls `previewBlastRadius`, then `gateInsertion`, then drops the temporary id so `createSteps` can mint a real one. `gateInsertion` appends one step titled "Approve blast radius", worker type `approval`, when `gate.insert` and `gate.fits` are both true. Steps named in `gate.waitFor` gain that index on `step.dependsOn`. A plan that does not fit comes back unchanged, with the reason still on the card.

### Undo

`planCompensations` reads effect rows. It does not enqueue. Only an `applied` forward effect is compensated. A compensation is skipped, so a second call sees the same keys.

| Forward kind | Compensation | What the applier does |
|---|---|---|
| createIssue | closeIssue | Transition the child to `CLOSE_STATUS_NAME` (Done) and add `ROLLBACK_LABEL` (`conductor-rolled-back`). The issue stays. |
| comment | recordRemovedComment | Delete that comment. A 404 is applied. The effect row is the record. |
| transition | restoreStatus | Transition back only while the issue is still at expectedStatusName. A child that is being closed skips this (`covered-by-close`). |
| field edit | restoreFields | A descriptor only. `enqueueEffect` does not accept that kind. |

closeIssue lists the comment-removal keys for the same issue on payload.dependsOnKeys, so the comment is removed before the close. `compensationApplies` refuses restoreStatus when the current status is not the expected one (`status-drift`).

`enqueueCompensations` in `src/effects/index.js` sends each descriptor through `enqueueEffect`. The discriminator is `undo:<forwardKind>:<forwardRequestKey>`. A second Undo returns `created: false` and does not push. No Rovo action and no panel resolver calls this function. The simulator does, in scenario `blast-undo`. `isRollbackResidue` is how that scenario recognises a closed, labelled child. `accountPreviewWrites` pairs card rows with the fake Jira log in `blast-preview`.

`replayRun` does not call `planCompensations`. After undo, the forward keys are still applied, so replay skips them. chaos.duplicateWrites on that dry run stays 0. Irreversible, and named on the plan: the closed child remains, memory rows stay, and the event log stays append-only.

Scenarios: `blast-preview` and `blast-undo` in `tests/simulation/scenarios.test.mjs`. Caps are in `tests/simulation/budget.mjs`.

## 8. Approval gates

Novelty #5. A gate is a step whose `step.workerType` is `approval`. `isApprovalGate` is that check. No new status and no new queue.

`startRun` enqueues createIssue with discriminator `child-issue` for the gate, stores the step `waiting`, and does not push `step-queue`. `reportStep` does not release a gate when some other step finishes. If a gate is left `queued` or `running`, the watchdog parks it back to `waiting` without incrementing the attempt and without a push.

`approveGate` reports the gate `done` through `reportStep`. The stored output is `gateApprovalOutput`: `approved` true, an actor (default `simulation` when the caller omits one), a note, and `generator` `human`. A second call, once the gate is `done`, returns `duplicate` true and does not release dependents again. A `failed` or `blocked` gate throws, and the product trigger turns that into an ignored event so the trigger itself does not fail.

Three ways a gate is inserted, all before `createSteps`, because `step.dependsOn` is not patched on a stored row:

1. **Plan-split, score.** `planSplit` calls `applyBlastGate` after `applyMemoriesToPlan` and before `applyBudgetReplan`. Section 7 is that insertion.
2. **Plan-split, lesson.** `lessonAsksForPerson` is true when the lesson text matches "needs a person", "needs approval", "human approval", or "ask a person". `applyMemoriesToPlan` then appends one `approval` step and points only the named step at it. It does not prepend `check-deps` on that path. An approval step already in the plan makes `gate.insert` false, so the blast pass does not add a second gate.
3. **Lead loop.** `maybeReviewWave` calls `gateLeadDrafts` in `src/run/approval.js` before it claims a `spawn`, and again when a stored spawn still has no next-wave rows. `gateLeadDrafts` calls `applyMemoriesToPlan` on the new drafts only. A prepended `check-deps` is not kept: shifting indexes would rewrite `step.dependsOn` on rows that already exist. A person-lesson gate is appended, and only the new draft that should wait points at it. Then `applyBlastGate` runs on the stored steps plus those drafts. Done steps are in that list and add no points, so a quiet follow-up stays under `BLAST_THRESHOLD`. A transition of the Epic, or enough new writes to reach the threshold, appends one `approval` step. The gate and any draft that lists it are stored `waiting` and are not pushed. Their child issues are still created.

When the card wants a gate and the run is already at 8 work steps, `gateLeadDrafts` returns `blocked` true and the original drafts as `ungated`. The lead chooses `ask` (`awaiting-review`) instead of a ninth issue. `conductor continue` then stores `ungated` with no approval step, because the person already answered. That is not a second pause status.

`collectSignals` choosing `ask` because a summary says "needs approval" is the same pause. It does not insert an `approval` step. The spawn list cannot name `approval`. A waiting gate is a work step, so `maybeReviewWave` does not run until the gate is `done`.

`childIssueUpdated` calls `approveGate` when the updated issue is a gate's child and the new status matches `done`, `closed`, `resolved`, `complete`, or `completed`. The note is `Transitioned to <status>`. The actor is the account on the product event. A non-approval child still gets a bare `done` through `reportStep`. The trigger sets allowLeadLlm false. The simulator's fake transition POST delivers this same handler, including the app's own undo transitions.

Scenarios: `approval-gate` (caller-supplied gate), `approval-blast` (score, five steps become six), `approval-lesson` (person lesson), `approval-trigger` (child transition, second delivery does not queue the draft again), `approval-lead-loop` (a spawned draft that transitions the Epic waits on the gate). `approval` in the same file is the lead's `ask` pause, not a gate.

## 9. Run budget, critical path, and ETA

Novelty #6. `initialRunBudget` in `src/run/budget.js` sets `budget.maxSteps` from `RUN_MAX_STEPS` (8), `budget.maxModelCalls` from `RUN_MAX_MODEL_CALLS` (8 steps times 3 attempts, plus `MAX_WAVES`, plus one summarize call, which is 28), and `budget.wallClockMs` from `RUN_WALL_CLOCK_MS` (8 times 12 minutes, 5,760,000). Usage counters start at zero. `budget.startedAt` is the clock `createRun` passes in. `summarize` does not count as a work step. An approval gate does.

`isWithinRunBudget` is a read. A false result does not change `run.status` and does not merge steps. There is no run-level token cap. `budget.usedTokens` is recorded. The limit on one chat is the max-tokens argument of that call. `commitRunBudget` is the model-call write, under the run lock. A meter of zero calls and zero tokens does not write, so `CONDUCTOR_LLM=off` adds no KVS write. The lead flushes its own chat after the wave claim. It does not call `applyBudgetReplan`, `criticalPathOf`, or `isWithinRunBudget`.

`criticalPathOf` and `scheduleFor` in `src/run/criticalPath.js` run on steps the caller already holds. Nothing is written back onto `run.budget`. Duration is the 12 minute deadline unless the step or its input carries a positive integer `input.durationMs`. `summarize` contributes nothing and is omitted. A `done` step contributes nothing. A waiting approval gate stays on the path. A running step with no specific duration uses the time left until `step.deadlineAt`. `scheduleFor` returns criticalPath (indexes, keys, durationMs), eta (remainingMs, finishAt), and budgetOutlook (over, reasons). Outlook reasons are `wall-clock`, `steps`, and `model-calls`. Equal to a cap is still inside, so eight serial default steps are not merged.

`getRunStatus` calls `scheduleFor` and returns budget, criticalPath, eta, budgetOutlook, and effectMetrics (`applied`, `deduped`, `retried`). `applied` and `retried` are counted from effect rows. `deduped` is the in-process tally plus `budget.effects.deduped` when a budget write that was already happening flushed it. `loadRun` attaches the same schedule. The panel header draws `budgetBadgeCopy` from it: steps, model calls, elapsed time against the wall clock, and the ETA.

`planSplit` calls `applyBudgetReplan` once, after lessons and the blast gate, before `prepareStepDraft` and `createSteps`. One call joins one cheap pair or joins nothing. Cheap means a planned duration of at most 12 minutes, and the step is not `approval`, `summarize`, `running`, `done`, `failed`, or `blocked`. The merged step keeps the upstream worker type. Its duration is the longer of the two, not the sum. Indexes come back as 0..n-1. Reasons: `within-budget`, `merged`, `merged-still-over`, `no-cheap-pair`, `merge-would-not-help`. A merge adds `detail.budgetReplan` on the existing `plan.created` event. It does not append kind `replan`. `replan` is the stall note from the watchdog. The lead does not merge. Spawned steps are created after the plan is stored.

Scenarios: `run-budget` and `critical-path`.

## 10. Chaos and self-heal

Novelty #7. `injectFault` in `src/chaos/faults.js` arms one of `FAULT_TYPES`: `kill-worker`, `duplicate-effect`, `jira-429`, for one run. The armed faults and the fired ones are stored on the run they are for, in `run.budget.chaos` (`updateChaosState` in `src/chaos/state.js`), so the step worker, the effect applier and the watchdog, which are other Forge functions than the webtrigger, see them. Until 2026-12-09 the schedule was process memory (docs/chaos-proof.md). `getRunStatus` returns only the three counters.

`isFaultInjectionEnabled` is the gate. It is true only for `CONDUCTOR_FAULT_INJECTION=simulation` together with `CONDUCTOR_SIMULATION=1` (or `true`), or for `CONDUCTOR_FAULT_INJECTION=development` together with `CONDUCTOR_APP_ENV=development`. An app env of `production`, `staging`, or `prod` is closed before the mode is read, so a copied variable cannot arm a fault there. A closed gate returns `{armed: false, reason: 'disabled'}` and does not store the spec.

`devDispatchWebtrigger` accepts a body `{injectFault}` and returns that gate result. It does not plan or dispatch on that body. The development webtrigger secret is checked first. The secret is not the gate.

What each fault does, and the heal that matches it:

- `kill-worker`. After the worker has read its evidence, the step stays `running` and no effect is queued. The watchdog retry is the heal (`recordKillHealed`), once the deadline has passed. The lead does not review a wave that still has a `running` step.
- `duplicate-effect`. A second `effect-queue` message for the same request key. The applier drops it because the row is already `applied`. Jira runs once. That drop is the heal. chaos.duplicateWrites stays 0 on this path.
- `jira-429`. The applier returns one 429. The existing retry applies the effect. That apply is the heal. retryAfterSeconds on the fault is 0–60. The queue cap is still 900.

Counters are stored on `run.budget` as chaos with injected, healed, and duplicateWrites, next to the `armed` and `fired` lists. Taking a fault (`takeKillWorker`, `takeDuplicateEffect`, `takeJira429`) moves injected in the same write; `recordKillHealed`, `recordDuplicateHealed` and `recordJiraWrite` in `src/chaos/counters.js` move healed and duplicateWrites. The object is omitted until a fault is armed, and only while the gate is open. `readChaosCounters` returns zeros when the key is absent. `injected` counts a fault that fired. `healed` counts the matching recovery. duplicateWrites counts a Jira mutation that completed twice for one request key. `chaosSummary` is the one panel line, shown only when a counter has moved.

`maybeReviewWave` does not read these counters. A kill leaves the step `running`, so the review waits. The watchdog retry appends `step.retried` and `watchdog.self-heal`. At two stalls it also appends `replan`. That event does not by itself change the next `spawn`, `stop`, or `ask`.

Scenarios: `chaos-counters` (one duplicate and one heal) and `chaos-proof` (all three faults on one research step: `injected` 3, `healed` 3, duplicateWrites 0, one child, one comment, run `done`).

## 11. Flight recorder

The log is the `event` entity. `replayRun` is a dry run: duplicateWrites 0, no model call, no write. An applied effect, or a journal event whose phase is `applied`, is a skip. Lessons are read with `lessonsAt` at `run.createdAt` and at now. They are not read with validFrom or validTo. `forkRun` reruns the transitive `step.dependsOn` dependents of step N. An empty `step.dependsOn` means the step starts with the run.

The behaviour, including where the blast card, the gate, the budget, and the chaos counters meet the lead, is [docs/superagent-architecture.md](superagent-architecture.md). The recorder write-up is [docs/flight-recorder.md](flight-recorder.md).

## 12. Phase

November is architecture, docs, and simulation. No live Jira or Rovo. No deploy to staging or production. From 1 December the demo site is where end-to-end testing happens. Finish that pass by about 12 December. Turn the LLM on only to record the demo video. Submit target 20 December. Deadline 22 December 2026, 12:00 Pacific. The calendar is [docs/milestones.md](milestones.md).
