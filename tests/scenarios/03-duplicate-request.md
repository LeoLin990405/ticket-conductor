# Scenario 03 — Duplicate request

Written scenario. It has not been run live. The offline check is `scenario 03` in `tests/e2e/pipeline.test.mjs`.

Two different duplicates. Both are idempotent. Neither creates a second Jira mutation. A third case is a stale worker event.

## A. Dispatch the same run twice

Preconditions: a plan exists for Epic **Ship payment refunds** and the run is still `planning`. `dispatch-run` calls `startRun`.

`idem:dispatch:<epicKey>:<hash(goal)>` is the key named in the original work-package note and in the router prompt. The app does not write it. `docs/DESIGN.md` records that. Dispatch dedupe is `startRun`: a run that has left `planning` is returned as it is, and no second `createIssue` is enqueued. A second `plan-split` with the same goal text is a new run. That is a new request, not this scenario.

`lock:run:<runId>` is also not a KVS key. The in-process lock is `withLock`, keyed `run:<runId>`. A conflicting `updateRun` throws `ConflictError` when `expectedUpdatedAt` does not match. That is separate from this duplicate.

Steps:

1. Call `dispatch-run` (or `startRun`) for the run.
2. Call it again with the same `runId`.

Expected:

- One `run` row. `runId` in the reply is that run. `status` is `running` after the first call and stays `running`.
- No second set of `step` rows, and no second push of `createIssue` for those steps.
- The Run panel lists the runs that were stored. It does not collapse two goals onto one row by hashing the goal.

## B. Enqueue the same effect twice

Preconditions: a step has an `effect` whose `requestKey` was computed by `requestKeyFor({ runId, stepId, kind, discriminator })`. `kind` is `createIssue`, `comment`, or `transition`. The discriminator does not include `attempt`.

`putEffectIfAbsent` writes the entity when the key is new, and returns `{ effect, created: false }` when the key is already there. A second `enqueueEffect` with the same key returns `{ requestKey, created: false }` and does **not** push `{ body: { requestKey } }` to `effect-queue`. The queue is at-least-once for a message that was pushed. The enqueue itself does not push a second message. A chaos `duplicate-effect` is the one place a second message is pushed on purpose, and the applier still applies the key once.

`effectApplierHandler` reads the effect. If `status` is `applied`, it returns without calling Jira. `effect.tries` stays where the first apply left it.

Expected for `createIssue`:

| Check | Expected |
|---|---|
| Effect rows for that `requestKey` | 1 |
| Queue messages from the duplicate enqueue | 0 more than the first insert |
| `effect.status` | `applied` |
| `effect.result.issueKey` | one key |
| `step.childIssueKey` | that same key |
| Jira children created for the step | 1 |
| `effect.tries` | unchanged by the duplicate delivery |

Expected for `comment`: one `commentId`. The Epic `[Conductor memory]` comment from `writeBack` is one comment even if the same request key is delivered twice.

Expected for `transition`: one transition to `toStatusName`. A duplicate delivery does not transition again.

A retry of the step (scenario 02) uses the same `requestKey` for the same `kind` and discriminator. The retry may post a new comment only when the discriminator differs (for example the comment is a distinct result). It must not create a second child issue.

## C. Stale worker event

Preconditions: `step.attempt` is `1` because the watchdog already incremented it. An older event arrives with `attempt` `0`.

Expected: `stepWorkerHandler` returns `{ status: 'stale' }` without `reportStep` side effects, without new effects, and without changing `childIssueKey`. The panel stays on attempt `1`.

## Expected panel

The effect timeline shows one `applied` row per `requestKey`. A duplicate delivery does not add a second `applied` row and does not add a second child-issue link.
