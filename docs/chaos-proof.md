# Can a fault armed through `dev-dispatch` fire in the worker or the applier?

Answers [RECORDING.md](RECORDING.md) "Open decisions" item 2. Read from `main` at `bb80c2c`. The pinning test is [`src/chaos/__tests__/faultBoundary.test.js`](../src/chaos/__tests__/faultBoundary.test.js).

## Resolved by #179 (2026-12-09)

The owner chose option 6 below and waived the freeze rule against a new key inside an `any` value ("豁免并合并"). On `main` 24c505c, development 5.60.0:

- `injectFault` needs a `runId` and stores the fault on that run, `run.budget.chaos.armed` (`src/chaos/state.js`).
- `takeKillWorker`, `takeDuplicateEffect` and `takeJira429` read the run they work on, move the fault to `run.budget.chaos.fired` and count `injected` in one write with `expectedUpdatedAt`, retried on a conflict. Two functions that try at once cannot both fire it. Forge KVS has no transaction here, so the compare is a read then a conditional write; a race inside that gap is still possible, and the in-process `chaos:<runId>` lock covers only one container.
- `recordKillHealed` (watchdog), `recordDuplicateHealed` and `recordJiraWrite` (applier) heal from `fired`, so they no longer need the memory of the function where the fault fired. `duplicateWrites` watches only the request keys a fault fired on.
- A closed gate reads and writes nothing more. Every simulation scenario without the gate has the same KVS totals as before; the three drill scenarios read more and their caps moved.
- `faultBoundary.test.js` now shows a fault armed in one module instance fired once in another and healed in a third.

**Verified live on 2026-12-09.** With `CONDUCTOR_FAULT_INJECTION=development` and `CONDUCTOR_APP_ENV=development` set on development and the faults armed through the webtrigger (RECORDING.md procedure C), run `845cc376` on TMG-1 (5.62.0) fired all three faults across functions: the watchdog healed the kill and the 429 healed, but the duplicate's second delivery met the row while it was still `applying` and was not counted as healed (#181 fixed that). Run `1145aa59` (5.63.0) then read "Fault drill: 3 faults injected, 3 recovered automatically, 0 duplicate Jira writes." with one child issue (TMG-12) and the run Done. On that run the same drop was missing from "duplicates skipped" (#182 fixed that; not seen live). Both variables were unset again the same day (5.64.0). The rest of this page is the analysis of the old code at `bb80c2c`.

## Short answer

- **In the same invocation: never.** The `injectFault` body returns before `dev-dispatch` can plan or dispatch anything. The code and a test both show this.
- **`kill-worker` and `jira-429`: only if Forge runs two different functions in one Node process.** The fault is armed in `devDispatch`. It is consumed in `stepWorker` or `effectApplier`. Those are different Forge functions. Forge's docs describe warm reuse of an environment between invocations, but they do not say different functions share one. We have no evidence that they do, so expect these two never to fire on a deployed install.
- **`duplicate-effect`: can fire, under ordinary warm reuse, if a second `dev-dispatch` call starts the run.** That fault is consumed where the effect is enqueued, and `startRun` enqueues inside `devDispatch`. Forge documents warm reuse as a best-effort optimisation, not a promise. Even when the fault fires, its `healed` count is claimed in `effectApplier`, which again needs a process shared across functions.
- **The panel line "3 faults injected, 3 recovered automatically" needs cross-function process sharing for 4 of its 6 counter moves.** Forge does not document that sharing. The best case under documented behaviour is "1 fault injected, 0 recovered automatically". The usual case is no chaos line at all. **The shot cannot be filmed as written.** The options are at the end.

## What the code does

### Where the schedule lives

`src/chaos/faults.js:70-71` keeps the armed faults in a module-level array (`let pending = []`). `injectFault` pushes onto it (`faults.js:337`). Each `take*` hook splices one entry out (`faults.js:350-356`). The file says so itself (`faults.js:13-14`): "The schedule lives in this process only … A cold start forgets it." The heal markers (`killedSteps`, `duplicateKeys`, `rateLimitKeys`, `writtenKeys`, `faults.js:81-106`) are module-level too. Nothing in production clears them: `resetFaultInjection` is called only from `resetEffectDependencies` (`src/effects/index.js:247`), and only the simulator and the e2e harness call that.

### Where each fault is armed, fired, and healed

| Fault | Armed in | Fired (taken) in | `injected` written by | `healed` claimed in |
|---|---|---|---|---|
| `kill-worker` | `devDispatch` (`src/dev/devDispatch.js:46-48`) | `stepWorker`: `ctx.faultCheckpoint` (`src/worker/index.js:456-468`) or after the body (`src/worker/index.js:555`) | `stepWorker` (`src/worker/index.js:526`, `:556`) | `watchdogHandler` (`src/watchdog/watchdog.js:518` → `claimKillHeal`) |
| `duplicate-effect` | `devDispatch` | `enqueueEffect` (`src/effects/index.js:383-386`), in whichever function enqueues | the same enqueuing function (`src/effects/index.js:393`) | `effectApplier` (`src/effects/applier.js:573` → `claimDuplicateHeal`) |
| `jira-429` | `devDispatch` | `effectApplier` (`src/effects/applier.js:285-299`, `guardJira429`) | `effectApplier` | `effectApplier`, on a later queue delivery (`src/effects/applier.js:839` → `claimRateLimitHeal`) |

`enqueueEffect` runs in several functions. When `dev-dispatch` gets `{runId}` or `{plan}`, it calls `startRun` (`devDispatch.js:133`), and `startRun` enqueues one `createIssue` per step (`src/run/stateMachine.js:462`). All of that happens inside `devDispatch`. When Rovo's `dispatch-run` starts the run, `startRun` runs in `dispatchRun` (`src/actions/index.js:485`). Step effects are enqueued in `stepWorker` (`src/worker/index.js:612`).

### What the manifest says

`manifest.yml:202-208` maps `step-queue` to the `stepWorker` function and `effect-queue` to `effectApplier`. `manifest.yml:209-212` gives the watchdog `watchdogHandler`. `manifest.yml:229-233` gives the webtrigger `devDispatch`. `manifest.yml:234-263` declares each one as its own function key with its own handler: `index.devDispatchWebtrigger`, `index.stepWorkerHandler`, `index.effectApplierHandler`, `index.watchdogHandler`. They are four separate Forge functions, not one handler with several triggers.

### Same invocation: never

`devDispatch.js:46-48` returns `injectFault(...)`'s result as soon as the body has an `injectFault` object. `planSplit`, `startRun`, and every other branch come later. A body that sends `injectFault` together with `runId` and `plan` arms the fault and does nothing else. The webtrigger cannot arm and dispatch in one call. Even if it could, the worker and applier hooks would still run in other functions.

### How the counters are stored

The counters are durable. `bumpChaosCounter` (`src/chaos/counters.js:82-121`) reads the run, adds one to `budget.chaos.{injected,healed,duplicateWrites}`, and writes the run back through the store (the Custom Entity Store on Forge). The panel reads that value. What is *not* durable is the link between a fault and its heal. The heal functions move `healed` only when they find the marker that `recordFaultInjected` left in process memory (`counters.js:131-145`, `faults.js:162-239`). So:

- The watchdog really does retry a killed step, because that retry is driven by the stored step deadline. But `healed` moves only if the watchdog's process holds the worker's kill marker.
- The applier really does drop a duplicate delivery, because the effect row is already `applied`. But `healed` moves only if the applier's process holds the enqueuer's duplicate marker.
- The 429 retry really does apply. But `healed` moves only if the retry delivery lands in the same `effectApplier` process that returned the 429.

The lock inside `bumpChaosCounter` (`chaos:<runId>`, via `withLock`) is in-process as well, so it does not serialise writes from two Forge functions. Its `store.updateRun(runId, { budget })` call passes no `expected*` condition (`src/store/storeCore.js:640`), so the last writer wins. If two functions rewrite the budget at the same moment, one change can be lost. That is a second, smaller risk, and it only matters once the faults fire at all.

## What depends on Forge runtime behaviour (not provable here)

Forge's own docs (fetched 2026-12-06):

- They say the runtime is built on AWS Lambda and that Lambda reuses warm execution environments across invocations ([Tenant data isolation](https://developer.atlassian.com/platform/forge/tenant-data-isolation/)). They also say the module cache is not cleared between invocations.
- The native runtime no longer guarantees that local state is cleared between invocations ([Upgrading from legacy runtime](https://developer.atlassian.com/platform/forge/runtime-reference/legacy-runtime-migrating/)). The same page says an app may be re-initialised after idling or to run several invocations at once.
- The [Native Node.js runtime](https://developer.atlassian.com/platform/forge/function-reference/nodejs-runtime/) page calls reuse non-deterministic.
- **None of these pages says whether two different function keys share an environment.** That is the fact `kill-worker` and `jira-429` depend on, and it is **unknown**.
- Even reuse of one function is best-effort. A second `dev-dispatch` call, or the 429 retry delivery, may land in a fresh environment.

The test cannot reproduce Forge. It pins the two ends instead:

1. **Same module instance (a warm process):** an armed fault fires once (`a fault armed in the same module instance fires once`).
2. **A fresh module instance (a cold start, or another function's process):** the schedule is empty, and no hook fires (`a fault armed in one module instance is not seen by a fresh instance`). The test gets the fresh instance by importing `faults.js?instance=…`, which makes Node evaluate the file again.

It also pins three facts. The `injectFault` body never dispatches. A duplicate armed through the webtrigger fires in a later `enqueueEffect` of the same instance, and its heal marker is invisible to a fresh instance. Each `take*` hook has exactly one caller file, and the manifest's four function keys are distinct. If a hook moves or the manifest merges functions, the test fails and this page needs a second look.

## Options to make the shot filmable

None is implemented here. Every option either changes the shot (an owner decision) or changes behaviour beyond a bug fix. The fault schedule can only cross functions through storage or a Forge variable, and a pure fix inside the existing code has neither.

Cost order, cheapest first:

1. **Film the simulator's chaos scenario.** `tests/simulation/scenarios.test.mjs:2775` ("chaos proof heals a kill, a duplicate, and a 429 in one run") runs all three faults in one process. It asserts the exact panel line at `:2925`: "Fault drill: 3 faults injected, 3 recovered automatically, 0 duplicate Jira writes." Run it with:
   `PATH=/opt/homebrew/opt/node@24/bin:$PATH node --test --test-reporter=spec --test-name-pattern "chaos proof" tests/simulation/scenarios.test.mjs`
   *Costs:* no code and no deploy. The shot shows a terminal, not the Jira panel, and the narration must say it is the simulator. That is a VIDEO.md edit and the owner's call.
2. **Film the stuck-step self-heal instead (procedure D, `CONDUCTOR_DEMO_STUCK_STEP`).** This is the fallback RECORDING.md already names. *Costs:* no code. No chaos line appears on the panel, and the "three injected faults" narration goes. It needs the owner's word and a VIDEO.md edit. The stuck step waits out the 12-minute claim plus the watchdog's next scan, so it needs a time cut.
3. **One live try on development, off camera, to settle the unknown.** The owner sets `CONDUCTOR_FAULT_INJECTION=development` and `CONDUCTOR_APP_ENV=development` and deploys development (RECORDING.md item 3). Then: arm the three faults, start a run with a second `dev-dispatch` call (`{runId}`), and read `budget.chaos`.
   *Costs:* a deploy, one run of Jira writes on the dev site plus cleanup, and up to about half an hour for the kill heal (12-minute claim plus the watchdog's scan cadence).
   *Expected result:* zeros for `kill-worker` and `jira-429`, unless Forge shares processes across functions. A success would still be luck. The recording take could land on fresh environments and show a partial line.
4. **`forge tunnel` for the chaos run.** If the tunnel runs every handler in one long-lived local Node process, the in-memory schedule would be shared, and the real panel could show all three counters. *Unknown:*
   - whether the tunnel really does use one process for all functions;
   - whether it delivers scheduled-trigger (watchdog) and queue invocations;
   - how it takes the two variables.

   Check all three in the Forge tunnel docs and with a dry run first. *Costs:* no code. The owner runs the tunnel (AGENTS-PROTOCOL allows a tunnel for testing). The tunnel needs the deployed manifest to match. The recording machine must keep the tunnel up for the whole run, kill heal included.
5. **Code change (needs the owner to waive "bug fixes only"):** carry the fault through data that already crosses functions, instead of process memory.
   - **How it would work:** the fault list comes from a Forge variable. "Consumed once" comes from fields every row already has:
     - kill only on `step.attempt === 1`, and heal when the watchdog moves that step to attempt 2;
     - 429 only on `effect.tries === 0`, and heal when a later try applies;
     - duplicate only on the `created: true` insert (once per key by construction), and heal on the dropped already-applied delivery.

     It adds no storage key, entity, attribute, queue, resolver, action, or module.
   - **Costs:**
     - It is a behaviour change across `faults.js`, `counters.js`, the worker, the applier, the watchdog, and `enqueueEffect`, with simulator and unit test updates.
     - It adds a variable whose value is the owner's call. Setting it and unsetting it each takes a deploy.
     - While it is set, every run on development gets the faults. Scoping by step id is impossible before the plan exists, so it would scope by worker type or by run.
     - The architecture freeze test would pass, but `docs/freeze.md` "Chaos" says the schedule is process memory, so the freeze note changes too.
6. **Excluded: keep the armed faults in storage.** A KVS key, or a new key such as `budget.chaos.armed` inside an existing `any` value, is the direct fix. `docs/freeze.md` forbids a new storage key, and its "Open risks" section says no new key goes inside an `any` value. Not proposed.

## Not verified

- No deployed or tunnelled run was made. No Forge variable was read or set, and no webtrigger was called. Everything here comes from code at `bb80c2c`, the unit test, and the Forge docs cited above.
- The simulator and the unit tests run every function in one Node process. That is why they pass while a deployed install may never fire a fault. They prove the logic, not the delivery across Forge functions.
