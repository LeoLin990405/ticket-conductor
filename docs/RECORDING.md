# Recording runbook — M5 demo video, model off

This is the page the owner follows to film [docs/VIDEO.md](VIDEO.md) on 2026-12-14 and 2026-12-15, after the 12-13 cleanup in [demo/seed.md](../demo/seed.md#7-cleanup-list-for-12-13). VIDEO.md keeps the narration, the shot list, and the seconds. This page says what to type, what to do outside the chat, and what text to expect on screen.

Where the text comes from. Panel and comment strings below are quoted from main at 87fade0 (`src/frontend/status.js`, `src/frontend/graph.js` `planRowAfter`, `src/blast/preview.js` `panelModel`, `src/worker/adf.js` `sourceLine`, `src/skills/runSubAgent.js` `renderFullOutput`, `src/run/stateMachine.js` `buildCreateIssuePayload`, `src/worker/content.js`, `src/skills/procedures.js`, `src/run/digest.js`, `src/run/leadLoop.js` `buildWaveReport`, `src/memory/comment.js`). They were produced by running the real functions offline, not by filming:

- The banners, blast cards, plan rows, and budget badge for L1, L4, and L6: `planSplit` on an in-memory store, then the panel loader `loadRun` (which calls `previewBlastRadius` and `panelModel`), then the copy functions in `src/frontend/`.
- The gate state in shots 6 and 7: the same L4 run after `dispatchRun`, with the gate's status and child key set by hand in place of the approval worker, and the gate's child issue description from `buildCreateIssuePayload`.
- The fork rows in shot 10: `forkRun` from step 0 of a finished L1 run.
- The Epic comments in shot 3: the model-off research, draft-spec, and check-deps workers on the seed, then `buildWaveReport` and `buildMemoryComment`.

Strings seen on the site say so, with the run id. `src/__tests__/recordingDoc.test.js` fails if a few of the key strings below stop matching the code. If a PR after 87fade0 changes `src/frontend/` or the Epic comment wording, re-check this page before you film.

Markers used below:

- **Variable**: depends on the run's data (issue keys, counts, times, what research found). Do not expect it word for word.
- **Unverified**: never seen live on the development site. Have the fallback ready.

## Open decisions before 12-14

These block a shot or change it. They are the owner's call. Nothing on this page decides them.

1. **Decided 2026-12-09: option (a), the recording Epic is PAY-188.** The panel on PAY-1 can no longer be empty. `loadRunsForIssue` lists runs by the Epic key from the app's storage (`listRunsByEpic`, up to 20). Deleting Jira issues does not remove runs, and the app has no delete path for them. PAY-1 has about a dozen runs and PAY-2 has two, so the "Empty panel" shot cannot be filmed on either. Options:
   - (a) Create one new Epic for the whole recording, with the `epic-refunds` summary and description from [demo/seed.json](../demo/seed.json), and record every PAY-1 shot on it. Its key replaces PAY-1 in every chat line below. Whether to move PAY-3 to PAY-6 under it (so research and check-deps find them) is part of the same decision.
   - (b) Film the empty panel on an Epic of a fresh site where the app was never run, and the rest on PAY-1. The cut then changes site once.
   - (c) Drop the empty-panel picture and open on the Rovo chat. That changes the shot list and the narration ("The Run panel is empty"), so VIDEO.md would need an edit and a new seconds total.
   Recommendation: (a). It is one issue, it is reversible, and every later shot starts from a clean "Runs on this Epic" list.
   **Done on 2026-12-09 (owner's choice (a)).** PAY-188 is an Epic in PAY with PAY-1's summary ("Ship payment refunds"), description and labels, and the same Relates link to PAY-2, so a check-deps step on it reads 1 linked issue, as on PAY-1. PAY-3 to PAY-6 stay under PAY-1: the research lines search `labels = refunds`, not the Epic's children. The `refunds` label was removed from PAY-1, so that search returns PAY-2 to PAY-5 and PAY-188, and a run on PAY-188 leaves PAY-188 itself out; PAY-1 would otherwise show as related work. **Run nothing on PAY-188 before shot 1**: any saved plan puts it under "Runs on this Epic" for good.
2. **The chaos proof ran live on 2026-12-09; the recording run still needs procedure C.** Until #179 (main 24c505c, development 5.60.0, 2026-12-09) the armed faults and their heal marks were process memory, and the webtrigger that arms a fault, the step worker, the effect applier and the watchdog are four Forge functions, so the drill could not work on the site (docs/chaos-proof.md). They are now stored on the run (`run.budget.chaos`, `src/chaos/state.js`), which every one of those functions reads; the owner waived the freeze rule against a new key inside an `any` value for this ("豁免并合并", 2026-12-09). The simulator and the unit tests pass with a fault armed in one module instance and fired and healed in others. **Live drills on TMG-1, 2026-12-09:** run `7b4e2b24` armed nothing (the calling terminal had no secret or URL set). Run `845cc376` (5.62.0, child TMG-11) read "3 faults injected, 2 recovered automatically, 0 duplicate Jira writes": the watchdog retried the killed step and the 429 healed, but the duplicate's second delivery arrived while the first was still `applying`, was dropped without a Jira call, and was not counted (fixed in #181). Run `1145aa59` (5.63.0, child TMG-12) read "Fault drill: 3 faults injected, 3 recovered automatically, 0 duplicate Jira writes." and Done; the duplicate and the 429 healed within a minute of dispatch and the watchdog retried the killed step at 09:45 UTC, about 17 minutes after it started. Procedure C is still the owner's, because only the owner's terminal has the webtrigger secret. If the counters stay at zero after the step has started, the fallback is still the stuck-step self-heal (procedure D), which changes the narration line about three injected faults: a VIDEO.md edit that needs the owner's word.
3. **Undo and the chaos proof need two development variables. Only CONDUCTOR_APP_ENV is set now.** The undo body refuses unless CONDUCTOR_APP_ENV is `development` (`devDispatchWebtrigger`). The fault gate needs CONDUCTOR_APP_ENV `development` and CONDUCTOR_FAULT_INJECTION `development` (`isFaultInjectionEnabled`). The status log entry "2026-12-05 to 2026-12-10 items, run 2026-12-04" in [docs/milestones.md](milestones.md) says `forge variables list` then showed only CONDUCTOR_LLM=off on development. Both were set on 2026-12-09 for the live drill in item 2 and unset again the same day (development 5.64.0), so the gate is closed. CONDUCTOR_APP_ENV `development` was set again later on 2026-12-09 for the undo check (development 5.67.0), so the undo body works and the fault gate stays closed until procedure A sets CONDUCTOR_FAULT_INJECTION. Variables apply only after a deploy, so procedure A ends with a development deploy by the owner.
4. **The narration says "use the starter Plan and run this Epic".** A bare starter lets the agent pick the goal and the steps, and it asks for Dispatch right away (see Chat rules). The lines below name the steps instead. A click on the chip sends "Plan and run this Epic" at once, with nothing typed after it (seen live on development 5.45.0, 2026-12-07, run `20ac6882`). In that try the agent did not use the Epic's summary line: the Plan split card read the goal "Implement idempotent refunds in the payment service" and five steps it made up, chained so that each waits for the one before, plus an approval gate. Neither the card, the panel heading nor the Rovo reply carried a "Plan and run this Epic:" prefix. So either type the starter text yourself and keep typing the rest of the line into the same box, or change that narration sentence later.
5. **The live-test issues PAY-21 and PAY-46 change the runs.** PAY-21 ("unknown dependency", under PAY-1) makes the lead spawn a wave-2 step. PAY-46 ("needs a decision", under PAY-2) can make the lead pause for review if research lists it. No shot in VIDEO.md needs either, so the cleanup list marks both for removal. If they stay, expect an extra step or a pause (see the gate shots).
6. **The assignee hint may name you. Decided 2026-12-09: the owner's name may be on camera.** The seed issues have no assignee, so `routingHintSentence` falls back to the reporter, usually the person who created the issues. Decide before 12-14 whether your display name may be on camera.

## Pre-flight, every recording day and after every development deploy

Run these in your own terminal. Nothing here prints a secret.

```bash
forge install list
```

Expect one row for one-atlas-wbha.atlassian.net, product Jira, environment development. That is the install you are filming. Production has no installation; do not install it for the video.

```bash
forge variables list -e development
```

Check each row:

- [ ] CONDUCTOR_LLM is listed with value `off` (`0` and `fallback` also mean off, `src/worker/llm.js`). **If the row is missing, the model is on.** An unset CONDUCTOR_LLM means the model runs. Stop and fix it before you film.
- [ ] CONDUCTOR_DEMO_STUCK_STEP is absent, unless today is procedure D. While it is set, step 0 of every new run hangs once.
- [ ] CONDUCTOR_FAULT_INJECTION is absent on 12-14. On 12-15 it is `development` only while you film the chaos shot.
- [ ] CONDUCTOR_APP_ENV is `development` on 12-15 (undo and chaos). It must never read `development` in production.
- [ ] DEV_WEBTRIGGER_SECRET is listed as an encrypted variable with no value shown. Whether `forge variables list` lists an encrypted variable at all is **unknown**; if it is not there and the undo call answers 403, set it again (procedure A).

`forge variables list` shows what is configured, not what the deployed build reads. A variable changed after the last deploy is not live yet. So also check the first run of the day on screen:

- [ ] Every child comment ends "Source: built-in rules, no model call." (`sourceLine`). The risk-review and test-plan checklists end "Source: built-in rules from skills/risk-review.md, no model call." and "Source: built-in rules from skills/test-plan.md, no model call." Both seen live on run `96c3add3` (development 5.45.0, 2026-12-07): PAY-94's list opened "5 risks to check:" and PAY-95's "5 test cases:".
- [ ] The budget badge reads "0 of 28 AI calls" (`budgetBadgeCopy`).
- [ ] If any comment reads "Source: Forge LLM (" followed by a model name, the model ran. Discard the take, fix the variable, deploy development, and start again.

After each recording day, write down the Forge console usage (KVS reads and writes, functions, LLM credits). M5's exit entry asks for it.

## Chat rules

Learned on 2026-12-06 (status log, "Router goal fix, checked live").

- **Which chat.** Use the blue "Ticket Conductor" chat: Ask Rovo, then the agent picker, then Ticket Conductor (the Jira installation's agent). Do not use the issue's Agents menu. That starts an autonomous agent session that plans by itself and waits for review.
- **Open the agent picker before you type.** On 2026-12-07, "Ticket Conductor" typed while the picker had not opened went to Jira's keyboard shortcuts: it assigned PAY-1 to the person typing and opened a Create dialog. Click "Rovo", click into "Search agents", then type. Click into the chat box before you send a line. If it happens anyway, close the dialogs without creating anything and set the assignee back to Unassigned.
- **Refresh follows the newest run.** Since #153, Refresh loads the newest run on the Epic without a page reload: after Plan split, after Dispatch, and after a new failing run (seen live on main b92b452, 2026-12-07). A run picked under "Runs on this Epic" stays on the panel until you pick another or reload the page. Before #153, Refresh kept the run already shown.
- **Jira's floating "N new comments" button can cover the panel.** Click it away, or reload the page, before you film a panel shot.
- **Open a new chat each recording day.** Older chats on PAY-1 and PAY-188 may hold unconfirmed Plan split cards. Never confirm one of them.
- **The agent cannot read the Epic.** It sees the key and the summary line only. A bare "Plan and run this Epic." is meant to make the goal the summary line, but on 2026-12-06 the agent still built the goal from a recalled decision on PAY-1 and, before the router example was removed, used another Epic's title. So every planning line below states the goal and the Epic key, and you read the goal on the Plan split card before you confirm it. If it is not the goal you typed, Cancel and send "Use exactly this goal: …". The card is Rovo's own rendering of the action input and can reword it: on 2026-12-12 one L1 card on TCS-1 read "Refunds will be idempotent on the payment ID, create one ledger line, and keep the original line through a webhook", and the saved run's panel heading was the typed goal word for word. So a card whose goal says the same thing in other words can be confirmed; then read the panel heading. If the heading is not the typed goal, the lesson shots will not match: plan again in a new chat. The owner decided on 2026-12-06 to keep it this way: `plan-split` does not read the Epic during the freeze.
- **A goal that matches a saved playbook exactly is replaced by that playbook's steps.** On 2026-12-06 the goal "Ship payment refunds" seeded the saved playbook `payment-refunds-ship` (six steps plus the gate) instead of the five steps typed. The goal below does not match a known playbook.
- **Cancel a card that adds a playbook you did not ask for.** On 2026-12-09 (development 5.70.0, TMG-1) the agent ended the goal with "[Conductor playbook name] invoice-csv-export" for a request that never named a playbook, although the router says not to; confirming it would save a playbook. Only shot 15 asks for one. On any other card, if the goal carries a "[Conductor playbook name]" line, Cancel and open a new chat (after a Cancel that chat sent the same card again), then paste the line again. Also cancel a card whose Steps read only `` `[{\ ``.
- **A decision on a research step is fine.** The agent may copy a recalled decision onto a research step's JQL as ". Constraint: …". Since #187 the worker drops it before the search, so the card is safe to confirm (seen live on run `92ed3e17`).
- **Name the steps.** "Plan a run for PAY-188 with N steps: 1) … (research), 2) …" gives a predictable plan. Say which step waits for which. Step 1 in the chat is step 0 on the panel; the panel and Fork run use the panel numbers.
- **Save first when the card is the shot.** The agent dispatches straight away when the message asks to run. "Save the plan. Do not start it yet." keeps the run in planning, so the blast card can be filmed before any Jira write. "Start the run." then dispatches.
- **Confirm the Rovo cards on camera.** `plan-split` shows a Plan split card and `dispatch-run` shows a Dispatch run card. If you press Cancel, the agent answers in text and does not offer the card again in that turn.
- **Five or more child issues insert an approval gate** (`BLAST_THRESHOLD` is 5, one point per child). The gate is approved by moving its child issue to Done. There is no Approve button.
- **A paused run is answered on the Epic.** If the run lozenge reads "Needs your input", comment `conductor continue` or `conductor stop` on the Epic.
- **Use one goal for every refunds plan.** Lessons match on shared words with the goal, and the lesson shots depend on that. The goal below is new wording on purpose: a saved playbook seeds a plan whose goal matches its own exactly, and the goals of the playbooks saved on PAY before 12-06 are not recorded.

The goal used in every PAY-188 line below:

```text
Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.
```

Option (a) was chosen, so every line below names PAY-188. In the Expect and Seen live notes, PAY-1 is the Epic of the earlier live runs: on the day read PAY-188 there (for example "1 linked issue on PAY-188").

## Shoot order

The cut order is the shot list in VIDEO.md. Filming happens in a different order, because an accepted lesson changes every later plan on the project and a set fault variable changes every run.

Shot numbers are the rows of the VIDEO.md shot list, in cut order, and match the headings under "Per shot".

**12-14** (plan, blast card, dispatch, gate, status). Pre-flight first.

- Shot 1, empty panel.
- Shot 2, blast card: line L1. The run is R1.
- Shot 3, dispatch: line L2. Write down R1's run id from the Rovo reply. Let R1 finish.
- Shot 4, lesson before: line L3 (the failing run), then L1 again (saved, not started).
- Shot 5, approval gate on the graph: line L4. The run is R2.
- Shot 6, gate stays waiting: line L2.
- Shot 7, budget and ETA: line L5.
- Shot 8, approve by moving the gate's child to Done.
- Shot 16, assignee hint: film from R1 or R2 once a research step is done.

**12-15** (the rest). The evening before or that morning, procedure A (variables, development deploy), then pre-flight.

- Shot 9, replay on R1.
- Shot 10, fork on R1.
- Shot 11, compensating undo on R1 (procedure B).
- Shot 14, chaos counters: line L6, procedure C, line L2. The run is R3.
- Shot 15, named playbook: line L7 (run R4 to done), then line L8.
- Shot 12, accept the lesson.
- Shot 13, lesson after: line L1 again (saved, not started).
- Shot 17, end card, in the editor.
- Procedure E: clear the fault variable, deploy development, pre-flight again.

Accepting the lesson is near the end on purpose. Once it is accepted, every PAY plan whose goal shares its words starts with check-deps, including the chaos and playbook plans. On 2026-12-04 the lesson was rejected after the shot so later plans were unchanged; doing the same after shot 13 is the owner's choice. A rejected lesson stays in the Lessons tab.

## Chat lines

Send each line as one message. Paste it rather than typing it: typing "POST /refunds" (in L1, L4 and L7) by hand opens Rovo's slash-action box at the "/" and splits the text. Seen live on development 5.46.0, 2026-12-07; the pasted line was sent exactly as written.

**L1**, three steps, saved:

```text
Plan a run for PAY-188 with 3 steps. Goal: Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line. Steps: 1) Find refund work already on this Epic (research), input: project = PAY AND labels = refunds ORDER BY created ASC. 2) Draft the refund API (draft-spec), input: POST /refunds. The idempotency key is the payment id. Step 2 waits for step 1. 3) Check the payment capture dependency (check-deps), input: Refunds require a captured payment. Name the blocking issue in PAY. Step 3 starts with the run. Save the plan. Do not start it yet.
```

**L2**, dispatch the saved plan:

```text
Start the run.
```

**L3**, one step that fails, saved and started. Type it in a new chat:

```text
Plan a run for PAY-188 with 1 step. Goal: Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line. Step: 1) Search refunds with a broken query (research), input exactly: project = PAY AND AND labels = refunds. Save the plan and start it.
```

The input is a JQL syntax error on purpose. The earlier input `project = PAY AND demofield = 1` does not fail: Jira's `/rest/api/3/search/jql` answers HTTP 200 with no issues for an unknown field, an unknown status value, a bad date and an unknown project, and HTTP 400 only for a syntax error. Seen live on development 5.45.0, 2026-12-07: the `demofield` line finished as run `551b647a` ("No related issues found for "Search refunds with a broken query"."), and the line above failed as run `f0c1363b`.

**L4**, six steps with a test plan and a risk review, saved:

```text
Plan a run for PAY-188 with 6 steps. Goal: Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line. No step waits for another. Steps: 1) Find refund work already on this Epic (research), input: project = PAY AND labels = refunds ORDER BY created ASC. 2) Draft the refund API (draft-spec), input: POST /refunds. The idempotency key is the payment id. A partial refund cannot exceed the captured amount. 3) Check the payment capture dependency (check-deps), input: Refunds require a captured payment. Name the blocking issue in PAY. 4) Draft the ledger rule (draft-spec), input: One ledger line per successful refund. A duplicate request returns the original line. 5) Test the duplicate webhook case (test-plan), input: refund.succeeded delivered twice must keep the original ledger line. 6) Review the refund delivery risks (risk-review), input: Idempotency on the payment id, partial refunds, webhook delivery, and the capture dependency. Save the plan. Do not start it yet.
```

Changed on 2026-12-13: steps 5 and 6 were a second check-deps and a second research step, whose comments add little on camera. A test plan and a risk review are built-in checklists taken from the Epic's own rules, so shot 8 can show what a step wrote. `demo/seed.json` keeps its six steps, which the tests use. Rehearsed on TCS-1 (development, main 4abf0c3): the card listed both new worker types, the plan saved 7 steps with the gate, and after the gate's child moved to Done the run read "7 of 7 planned steps done · summary done", "Jira changes: 15 written, 0 duplicates skipped". Both comments ended with their skill's source line.

**L5**, status (the starter chip of the same name works too):

```text
Show the status of this run
```

**L6**, one research step for the chaos run, saved:

```text
Plan a run for PAY-188 with 1 step. Goal: Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line. Step: 1) Find refund work already on this Epic (research), input: project = PAY AND labels = refunds ORDER BY created ASC. Save the plan. Do not start it yet.
```

**L7**, a named playbook run, saved and started:

```text
Plan a run for PAY-188 with 2 steps and save it as a playbook named refund-checks. Goal: Check the refund API against the capture dependency. Steps: 1) Draft the refund API (draft-spec), input: POST /refunds. The idempotency key is the payment id. 2) Check the payment capture dependency (check-deps), input: Refunds require a captured payment. Name the blocking issue in PAY. Step 2 waits for step 1. Save the plan and start it.
```

**L8**, reuse the playbook, saved:

```text
Plan a run for PAY-188 that reuses the playbook named refund-checks. Goal: Check the refund API against the capture dependency. Save the plan. Do not start it yet.
```

Changed on 2026-12-12 after a rehearsal on TCS-1 (development 5.73.0). The old line, "Plan a run for … from the playbook …", gave a Plan split card whose goal was that sentence, with no playbook line and five steps the agent made up; that card was cancelled. The line above names the goal of L7 as well, so the plan finds the playbook by name and by its goal. Its card read "Playbook: refund-checks-rehearsal" and still listed made-up steps, but the saved run `e56f8955` had the playbook's two steps, the second waiting for the first. Confirm it and film the panel, not the card's step list.

`refund-checks` is a new name. Playbooks saved on PAY before 12-06 (`refund-shipping` in the 12-05 to 12-10 entry) are not reused unless named.

## Per shot

### 1. Empty panel (12 s)

- **Chat.** None. Open Ask Rovo and the agent picker so the starter "Plan and run this Epic" is visible.
- **Off chat.** Decision 1 first. Open the Epic with no run.
- **Expect.** `emptyRunCopy`: header "Nothing planned for this Epic yet". Description: "To start, click Ask Rovo, pick Ticket Conductor in the agent picker, and choose "Plan and run this Epic". It shows a plan first. Confirm the Plan split card to save it and the Dispatch run card to start it. Nothing is created in Jira before Dispatch run. Then press Refresh to follow the steps here. No Ask Rovo button, or no Ticket Conductor in the picker? This site does not have Rovo yet: a site admin can turn it on, or install the app on a site that has Rovo."

### 2. Blast card, under the threshold (22 s)

- **Chat.** L1. Confirm the Plan split card.
- **Off chat.** Press Refresh on the panel. Since #167 a saved plan is checked four more times after each Refresh, at 2, 4, 8 and 16 seconds, and then the panel stops polling it (seen live on run `6038a6f0`, development 5.53.0, 2026-12-08: loads at 4.4, 12.3, 21.6 and 38.7 seconds after Refresh, then none).
- **Expect, banner.** `runStageCopy`, title "Plan saved, not started", body "3 steps saved. Nothing has been created in Jira yet. Check the preview below, then confirm the Dispatch run card in Rovo (or ask Ticket Conductor to start the run). Press Refresh after you confirm. For about 30 seconds after each Refresh the panel checks by itself whether the run has started." (the last two sentences since #167; seen live on run `52a73630`, development 5.54.0)
- **Expect, card.** `panelModel`, title "Blast radius: what this run changes in Jira", information colour, no gate note. Summary: "This run will make 3 new child issues, 4 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave." Rows (Change, Where, Content, When): "Create issue | Sub-task "Find refund work already on this Epic" under PAY-1 | One child issue for this step | Will happen", then "Add comment | Child issue "Find refund work already on this Epic" | Research findings | Will happen", the same pair for steps 1 and 2 ("Draft spec", "Dependency check"), and last "Add comment | PAY-1 (the Epic) | Run summary and what was saved to memory | Only if the run finishes". The Where text `Child issue "Find refund work already on this Epic"` was seen live on run `b8ae342f` (development 5.45.0, 2026-12-07).
- **Expect, steps.** Each row's lozenge reads "Not started" and its hover reads "Starts after you confirm the Dispatch run card in Rovo." The plan list shows the rows in this order: "Step 0: Find refund work already on this Epic", "Step 2: Check the payment capture dependency", then "· Step 1: Draft the refund API", indented because it waits for step 0. Every row's hint reads "starts after you confirm the Dispatch run card", step 1's too: before Dispatch every step is queued, and "waits for step 0" appears only once the run starts (`planRowAfter`). Seen live on run `57789367` (development 5.45.0, 2026-12-07): the banner, the card summary and rows, the row order, every hint and the hover as quoted here, and no "Lessons that changed this plan" section while the shot 4 lesson was Proposed. Right after Dispatch the same rows read "running now" (step 0), "queued to run" (step 2) and "waits for step 0" (step 1).
- **Expect, memory.** Since #156 and #157 (development 5.48.0, seen live on run `1508d612`, 2026-12-08 02:55 UTC): the Rovo reply quotes decision `e24ad039` ("I found a related decision in the project memory: "Refunds are idempotent on the payment id. A duplicate webhook returns the original ledger line and does not create a second one.""), and the saved plan shows step 1 "Draft the refund API" with "Constraint: Applied decision — …" followed by the same text. The reply no longer mentions a "watchdog retry" lesson: plan-split now reuses accepted lessons only. `e24ad039` was recorded on PAY-1 on 2026-12-08 UTC with the text of `expectedWriteBack` in demo/seed.json. It replaces `c2748d4e` (2026-12-04), which had fallen out of the 50 newest memory rows on PAY, so neither recall nor plan-split saw it. **Since 5.56.0 both decisions are recalled.** #171 moved old lesson versions out of those 50 rows, which brought `c2748d4e` ("A refund is idempotent on the payment id, and a duplicate refund request returns the original ledger line.") back into reach. On run `3fe6c9f2` (development 5.56.0, 2026-12-08) the reply quoted both decisions by their text, both were added as constraints on "Draft the refund API", and the Memory tab listed two decision lines. The draft spec's "Context" prints both, one "Decision recorded for this project: …" sentence each (simulation, 2026-12-09; not seen live). The agent often copies the decision into the draft step's input as "Constraint: Applied decision — …"; since #177 that line is not an acceptance criterion (seen on TMG-7, run `dc9813a3`, 5.59.0), so the criteria are the Epic's own rules. The app has no action that retires a memory, and on 2026-12-08 the owner chose to keep both. Film shot 2 with two decisions in the reply, two constraints on "Draft the refund API" and two decision lines in the Memory tab; the two texts say the same rule in different words, which is how a team's memory looks after a decision is recorded twice.
- **Variable.** The Rovo reply wording. The step titles and dependencies stay as typed.

### 3. Dispatch (16 s)

- **Chat.** L2. Confirm the Dispatch run card. Write down the run id from the reply (R1); procedure B needs it.
- **Off chat.** Press Refresh once the Dispatch run card is confirmed, then leave the panel. If Refresh lands before the backend has started the run, the panel shows the saved plan (lozenge "Planning"); since #167 it checks again at 2, 4, 8 and 16 seconds and follows the run once it starts. Seen live on run `6038a6f0` (development 5.53.0, 2026-12-08): Refresh right after Dispatch showed "Planning" at 2.1 seconds and "Running · 0 of 3 steps done · 3 about to start" at 5.6 seconds, with no second Refresh. Before #167 the panel stayed on the saved plan (run `841b2397`, 5.52.0). If the run takes longer than about 30 seconds to start, press Refresh again. Once the lozenge reads "Running", do not touch the panel: since #163 and #164 it polls every 2 to 30 seconds, reads only new events, and keeps polling after the run turns Done until the summary step is done and the run's last Jira write (the Epic's memory comment) has landed, then stops. Before that change (production 2.10.0, run `62d73f0a`, 2026-12-10) it could stop one write short: "Jira changes: 14 written" and "1 comment is still to come" until Refresh.
- **Expect.** Run lozenge "Running", then "Done". Progress line (`runProgressCopy`) while it runs, for example "1 of 3 planned steps done · 2 running · summary waits for the steps" (**variable**). When finished: "3 of 3 planned steps done · summary done". The run turns Done before its summary step runs, so the line passes through "3 of 3 planned steps done · summary about to start" (#165) and "· summary running" first. Seen live on run `44e6f614` (development 5.52.0, 2026-12-08), with no Refresh after the run started: "Running · 0 of 3 steps done · 1 running · 1 about to start · 1 waiting for earlier steps", then 1 and 2 of 3, then Done with "summary about to start" for about 10 seconds, "summary running" for 2, and "summary done"; the panel made no further call in the next 22 seconds. On run `52cf7743` (5.51.0) the queued summary lasted about 5 seconds, so the time on each clause is **variable**. Before #164 the panel stopped polling at Done and stayed on "summary running" until Refresh. Banner "Run finished": "3 child issues were made: PAY-a, PAY-b, and PAY-c. Each step wrote its result as a comment on its own child issue. Open them from the Steps table. Ticket Conductor also added 2 comments to this Epic with the run report." (keys **variable**; the Epic count is the wave report plus the memory comment, so 2 if the lead stops after wave 1). Card summary after the run: "This run made 3 child issues and 5 comments."
- **Expect, comments.** Each child comment ends "Source: built-in rules, no model call." The Epic gets one `[Conductor wave]` comment per wave (the lead's report, `buildWaveReport`): "Report back, you decide.", then "Wave 1 finished (3 steps).", the reason (for example "The wave covered the goal and left no follow-up, so the run stops."), the heading "What the wave found" with one line per step, then the heading "You decide" and "The lead is stopping the run. A summary comment follows." Then one `[Conductor memory]` comment: "Run "Ship payment refunds" completed 3 steps." with one line per step. The quoted name is the Epic's summary line, not the typed goal (`composeSummary` prefers the Epic summary; seen live on run `8fc9d5d6`, whose typed goal was the one above). For L1 the step lines read "Find refund work already on this Epic: Found N related issues: …", "Draft the refund API: 3 acceptance criteria. First: …", and "Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "capture"." (counts and issue lists **variable**; offline the search returned the seed issues with the refunds label, without PAY-1 itself). Since #148, seen live on run `f70cb77e` (L4 ending "Save the plan and start it.", development 5.46.0, 2026-12-07): each check-deps line ends with a sentence naming what that step checks ("None of them mentions "capture"." and "None of them mentions "duplicate"."; "PAY-N mentions "…"." when a linked issue does), research listed PAY-2 to PAY-5 without the Epic itself, and the two draft-specs opened with their own rules ("First: A partial refund cannot exceed the captured amount." and "First: One ledger line per successful refund."). A check-deps step on an issue with no links read only "No linked issues on PAY-n." without that last sentence (the wave-2 spawn PAY-110 on PAY-21). Changed in #151, not yet seen live: a step whose title names no subject now ends "No linked issues on PAY-21. No dependency is recorded for it in Jira yet." Since #151 the PAY-1 "Draft the refund API" spec no longer lists the typed goal as a criterion or the idempotency rule twice (seen live on PAY-136, run `a9a69b88`, main b92b452, and on PAY-149, run `1508d612`, 5.48.0). PAY-149's comment read, in order: "Draft the refund API", "Proposal", "POST /refunds. The idempotency key is the payment id.", the heading "Context" with "Decision recorded for this project: Refunds are idempotent on the payment id. A duplicate webhook returns the original ledger line and does not create a second one.", then "Acceptance criteria": "A refund is idempotent on the payment id.", "A partial refund cannot exceed the captured amount.", "The webhook refund.succeeded must keep the original ledger line when it is delivered twice.", and the source line. The memory comment's line read "Draft the refund API: 3 acceptance criteria. First: A refund is idempotent on the payment id." The Context heading appears only when the decision was recalled for the plan (shot 2); on PAY-136, planned before 5.48.0, it was absent. The headings "What the wave found" and "You decide" were seen as real headings in the wave comment on both runs (#154; before it they were plain text). The wave report has the same lines; the memory comment cuts long ones at "…". An approval gate is listed as "approved" and not counted. Seen live on 2026-12-06: the memory comment's counted steps and plain step lines on run `fb2d88d3` (development 5.43.0), which also had a risk-review line ("5 risks to check. First: …") that L1 does not; the gate line "Approve blast radius: approved" in both comments on run `8fc9d5d6` (development 5.44.0, since #140).
- **Expect, Memory tab.** Under "Reused by this plan": 'Decision (this project), added as a constraint on "Draft the refund API": Refunds are idempotent on the payment id. A duplicate webhook returns the original ledger line and does not create a second one.' (since #170 and #172; seen live on run `3fe6c9f2`, development 5.56.0, 2026-12-08, where it was one of two decision lines, see "Expect, memory" above). Before #170 the line was the stored note with its storage id, "applied memory e24ad039-c172-4f59-a731-791cc1f6be1d (confidence 0.75, scope project) by adding it as a constraint on "Draft the refund API"" (run `1508d612`, 5.48.0); between #170 and #172 it began "Saved memory (this project), …" (run `52a73630`, 5.55.0). Under "Saved by this run": "Decision: Refunds are idempotent on the payment id. …". Seen live on run `1508d612` (5.48.0). Since #157 these plan citations are stored apart from the project's 50 newest memory rows, so new plans no longer push the decision out. Runs planned before 5.48.0 (`a9a69b88`, `1596e4c0`) read "This plan did not reuse any lessons or memories."
- **Step briefs.** One full stop between sentences. The summary step's doubled full stop (run `1596e4c0`) was fixed in #159 and seen fixed on 5.49.0; the same doubling after an upstream result ("…issues"..") was fixed in #176 and seen fixed on TMG-1, run `88735d8c` (5.58.0). A run planned before a fix keeps its stored briefs, so film runs made after the last deploy.
- **Variable.** If research or check-deps names a phrase the lead reacts to ("unknown dependency", "linked bug(s)", "needs a decision"), the lead spawns or asks. With PAY-21 and PAY-46 removed, the seed has none of them.

### 4. Lesson, before (22 s)

- **Chat.** L3, in a new chat. Read the Plan split card before you confirm: its Steps JSON must show the input `project = PAY AND AND labels = refunds`. Confirm both cards. Then, once the Lessons tab shows the lesson, L1 again and confirm only the Plan split card.
- **Expect, failing run.** The research step fails on the JQL syntax error (Jira HTTP 400) within about 30 seconds; its child issue gets no comment. Run lozenge "Blocked", progress line "0 of 1 step done · 1 stopped", plan row "Failed" with the hint "stopped, see the banner above". Banner `blockedRunCopy`, title "This run is blocked", body "0. Search refunds with a broken query is failed. It failed and has no automatic retries left. Its child issue is PAY-n. Retry step runs it again from the start. Jira changes it already made are not made a second time." (key **variable**). Seen live on run `f0c1363b` with PAY-97 (development 5.45.0, 2026-12-07). The title is "This run is blocked" even though the step is failed, because the run's own status is blocked; the code's other title, "This run failed", needs a run whose status is failed. Since #148, seen live on run `2d8cc062` with PAY-102 (development 5.46.0, 2026-12-07), the body reads "0. Search refunds with a broken query failed and has no automatic retries left. Its child issue is PAY-n. Retry step runs it again from the start. Jira changes it already made are not made a second time." (key **variable**). The title "This run is blocked" is unchanged. Film this newer body.
- **Expect, Lessons tab.** A new row with the lozenge "Proposed" and the line "0 votes · confidence 0.55 · applies to this project · valid since 2026-12-14" (`lessonMetaLine`; the date is the day you film). Seen live on 2026-12-07 with "valid since 2026-12-07". The lesson text starts "Last run failed on step "Search refunds with a broken query" (research) failed: Jira JQL search failed with HTTP 400:" and then quotes Jira's raw JSON error, the goal, and the same error a second time; both quotes are cut off with "…" (**variable**). It is long and reads awkwardly on camera; frame the lozenge and the meta line. Since #148, seen live after run `2d8cc062` (development 5.46.0, 2026-12-07): 'Last run failed on step "Search refunds with a broken query" (research): Jira JQL search failed with HTTP 400: Error in the JQL Query: Expecting a field name but got 'AND'. The goal was "Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.".' (**variable**). The error is quoted once. It ended with a doubled full stop (`line.".`). Since #151, seen live after run `bee0518d` (step title "Search refunds with a garbled query", main b92b452, 2026-12-07): the goal's own full stop is dropped inside the quotes, so the text ends `original line".` with one full stop, and the lozenge "Proposed" sits in full on its own line above the text (#153; before it the lozenge was cut to "P.."). The tab still showed one row, not two, and the 5.45.0 text was gone: the failure was merged into the lesson from `f0c1363b` (same step title and same error) and its text rewritten. Both runs were on 12-07, so the date cannot tell an update from a new row.
- **Expect, second three-step plan.** Same three rows in the same order, no check-deps added, no "Lessons that changed this plan" section. Card text as in shot 2. Seen live on run `57789367`, saved while the lesson above was Proposed. Since #155 the watchdog leaves a plan that was saved and not started alone: no retry and no "watchdog retry" lesson (seen live on run `6f7c9436`, still "Not started" with retries 0 after the 18:15, 18:30 and 18:45 UTC ticks on 2026-12-07). Before #155, saved-only plans left Proposed "watchdog retry on stuck step" lessons on PAY. All 13 were rejected on 2026-12-08 (one had been outside the 50 rows the Lessons tab reads until #171 moved old lesson versions out), and since #169 the tab lists Proposed, then Accepted, then Expired and Rejected lessons, so they sit at the bottom.
- **If the card is malformed.** In a chat that had already run L3, the next two planning messages produced a Plan split card whose Steps field read only "`[{\" (once with no Goal). Cancel it, open a new chat with Ticket Conductor, and send L3 again. The same line in a new chat produced a correct card.
- **Check.** If the new lesson shows "Rejected" instead of "Proposed", it was merged into an older lesson with the same cause (same step title and same error, `recordFailureLesson`). Change the step title in L3 and run it again. On 2026-12-07 it was Proposed. **On filming day the 12-07 lesson is still on PAY** (the Jira cleanup does not remove lessons, see demo/seed.md section 7), so L3 as written updates that row instead of adding one. To film a new row appearing, change the step title in L3 to one not used before, and say so in the runbook copy you film from.

### 5. Approval gate on the graph (22 s)

- **Chat.** L4. Confirm the Plan split card. The lesson from shot 4 must still be Proposed.
- **Expect, Rovo.** The plan reply lists seven steps, the last one "Approve blast radius" (wording **variable**). Since #154 the agent relays the saved plan's own note; seen live on run `1596e4c0` (main b92b452): 'Note: Saved 7 steps; the run has not started. Step 6 "Approve blast radius" is an approval gate. Steps 0 to 5 wait for it. When the run starts, the gate gets its own child issue; move that issue to Done to approve.' The dress rehearsal on 5.46.0 had a six-step reply saying "all running in parallel". Six children score 6, which meets `BLAST_THRESHOLD`, so `applyBlastGate` appended the gate before the steps were stored.
- **Expect, panel graph.** Seven rows. Step 6 "Approve blast radius" (worker type approval) comes first, because it waits for nothing; then "· Step 0" to "· Step 5", each indented one level because each waits for step 6. Before Dispatch every row's hint reads "starts after you confirm the Dispatch run card" (offline; the planning state of this plan was not filmed on 12-06, because run `8fc9d5d6` saved and started L4 in one line).
- **Expect, card.** Recomputed from the stored steps, so the gate is already in the plan. Since #153 the card has the warning colour (pale amber, orange triangle) and the gate note 'Step 6 ("Approve blast radius") is the approval gate. Steps 0, 1, 2, 3, 4 and 5 wait for a person to approve it first. To approve, move its child issue to Done; that issue is created when the run starts.' (seen live on run `1596e4c0`, main b92b452, 2026-12-07; dark text on pale amber reads well on camera). Before #153 the card had the information colour and no gate note. Summary: "This run will make 7 new child issues, 7 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave." The gate row: "Create issue | Sub-task "Approve blast radius" under PAY-1 | Approval issue: a person moves it to Done to approve | Will happen".
- **Variable.** If the agent adds dependencies you did not type, the path is longer than in shot 7. Cancel is too late once the Plan split card is confirmed; plan again with L4.

### 6. Gate stays waiting (14 s)

- **Chat.** L2. Confirm the Dispatch run card. This is R2.
- **Expect, banner.** `awaitingReviewCopy`, title "Waiting for your approval", body "Move PAY-g to Done to approve "Approve blast radius". Work that depends on it stays paused until you do." (key **variable**).
- **Expect, progress.** "0 of 7 steps done · 1 waiting for approval · 6 waiting for earlier steps" (seen live before approval on run `b8ae342f`, development 5.45.0, 2026-12-07).
- **Expect, card.** "This run has made 7 child issues so far; 7 comments (1 only if the run finishes) are still to come. The lead also posts one progress comment on the Epic for each wave." The gate note stays, in the warning colour, and now ends "… To approve, move PAY-g to Done." (seen live with PAY-142 on run `1596e4c0`).
- **Expect, hover.** Every row's lozenge reads "Waiting". The gate's hover (`stepWhy`) is the banner's first sentence, "Move PAY-g to Done to approve "Approve blast radius"." (seen live on run `8fc9d5d6` with PAY-84). The rows behind the gate have no hover sentence.
- **Expect, plan rows.** The gate's hint reads "waits for a person to move PAY-g to Done" (seen live on run `fb2d88d3`, "waits for a person to move PAY-76 to Done"). Steps 0 to 5 read "waits for step 6" (seen live on runs `fb2d88d3` and `8fc9d5d6`).

### 7. Budget and critical-path ETA (18 s)

- **Chat.** L5, while the gate is still waiting.
- **Expect, badge.** `budgetBadgeCopy`, label "Within budget", body "7 of 8 planned steps · 0 of 28 AI calls · 0 min of 96 min used · About 24 min left (longest chain: steps 6 → 0)." Offline value for the plan above. The first number is the plan's step count, gate included; it is set when the plan is saved and grows only if the lead spawns a step. The minutes used and the second step on the chain are **variable** (any of 0 to 5 ties). "0 of 28 AI calls" was seen live on run `8fc9d5d6`.
- **Variable.** The Rovo reply is the agent's own wording of the `get-run-status` result. Expect the status running, steps waiting on step 6, the budget caps (8 steps, 28 model calls, 96 minutes), the critical path, and the time left. Since #154 the reply relays the action's own message. Seen live on run `1596e4c0` (main b92b452): 'Run status: running. Within budget: 7 of 8 planned steps · 0 of 28 AI calls · 2 min of 96 min used · About 24 min left (longest chain: steps 6 → 0). Step 6 "Approve blast radius" is an approval gate. Steps 0 to 5 wait for it. Move PAY-142 to Done to approve.' followed by the step table. On 5.46.0 the reply had only the status and the table.

### 8. Approve by transitioning the child (20 s)

- **Chat.** None.
- **Off chat.** Open the gate's child (PAY-g) from the Steps table. Move it to Done. Its description ends "To approve, move this issue to Done. The steps that wait for it start after that." (`buildCreateIssuePayload`; seen live on run `b8ae342f`, development 5.45.0, 2026-12-07, approval child PAY-92).
- **Expect.** The gate row turns "Done" and the other rows leave "Waiting". When the run finishes the progress line reads "7 of 7 planned steps done · summary done" (the gate counts as a planned step; the five-step run on 2026-12-06 read "6 of 6 planned steps done · summary done", and run `8fc9d5d6`, this same L4 plan with PAY-21 still on the site, read "8 of 8 planned steps done · summary done" after the lead spawned a check for PAY-21). Banner "Run finished": "7 child issues were made: … Each step except the approval wrote its result as a comment on its own child issue. Open them from the Steps table." followed by the Epic comment sentence (keys and counts **variable**; the sentence "Each step except the approval wrote its result as a comment on its own child issue." was seen live on run `b8ae342f`, development 5.45.0, 2026-12-07). Card after the run: "This run made 7 child issues and 8 comments." (offline expectation; the 12-06 five-step run read "This run made 6 child issues and 7 comments."). Counts are **variable** if the lead spawns or asks. After approval the card turns information blue and its note reads 'Step 6 ("Approve blast radius") was approved: PAY-g was moved to Done, so steps 0, 1, 2, 3, 4, 5 and 7 could start.' (seen live on run `1596e4c0` with PAY-142; card "This run made 8 child issues and 10 comments."). That run still had PAY-21, so step 7 was the wave-2 spawn, which did not wait for the gate. Since #159 the note names only the steps that waited for the gate: "… PAY-g was moved to Done, so steps 0, 1, 2, 3, 4 and 5 could start." (seen live on run `512d12c7` with PAY-160, development 5.49.0, and on run `5b2bc708` with PAY-168, 5.50.0, both with PAY-21 still on the site). With PAY-21 removed there is no step 7.
- **Expect, panel after approval.** Since #163 the panel keeps polling every 30 seconds while the run waits at the gate, so it turns to Done without Refresh. Seen live on run `5b2bc708` (5.50.0): the gate was moved to Done at 254 seconds after Refresh, the next two polls (262 and 293 seconds) still showed the gate waiting, and from 324 seconds the panel polled about every 3 seconds and reached Done at 334 seconds. The backend took about 40 to 70 seconds to pick up the approval, and the panel up to one 30-second wait more to see it, so cut or keep the camera rolling. On 5.49.0, before #163, the panel stopped after six polls and stayed on "1 waiting for approval" until Refresh. On production 2.10.0 (run `62d73f0a`) the panel reached Done 16 seconds after the approval, then stopped at "summary done" with the card on "7 child issues and 7 comments; 1 comment is still to come"; Refresh gave "8 comments". The panel now polls until that last comment lands; on a build without that fix press Refresh once after Done.
- **Then film the risk review.** Open the child "Review the refund delivery risks" from the Steps table and hold on its comment. Produced offline from `runChecklist` with PAY-188's description and the L4 goal (main 4abf0c3), **variable** if the Epic text changes:
  - "Delivery risks for this step, taken from the Epic's own rules." then "5 risks to check:"
  - "Risk if missed: A refund is idempotent on the payment id."
  - "Risk if missed: A partial refund cannot exceed the captured amount."
  - "Risk if missed: The payments service owns capture."
  - "A failure halfway through must not leave half-written data"
  - "Existing behaviour outside this Epic must keep working (regression)"
  - "Source: built-in rules from skills/risk-review.md, no model call."
  The test plan's child ("Test the duplicate webhook case") opens "5 test cases:" with "Case: A partial refund cannot exceed the captured amount. Test at the limit and just past it." It is a cutaway if the shot has time.
- **If the run pauses.** Run lozenge "Needs your input", banner title "Report back, you decide", body ending "To answer, comment "conductor continue" or "conductor stop" on this Epic, or move the Epic to In Progress (continue) or Done (stop)." Comment `conductor continue` on PAY-1 (off camera) and cut to the finished panel.

### 9. Replay (20 s)

- **Off chat.** On the Timeline tab, pick R1 under "Runs on this Epic" (each button reads like "2026-12-14 15:02 UTC · Done", `runChoiceLabel`; the newest run's button starts with "Newest · "). Scrub the flight recorder, then press Replay run.
- **Expect.** "Replay result" box, `replaySummaryCopy`: "Run against Jira as it is today, every step would produce the same result. N Jira changes from this run already happened and would be skipped. Replay wrote nothing." N and the first sentence are **variable**: if research would now find other issues, the first sentence reads "Run against Jira as it is today, step 0 would produce a different result." If a lesson was accepted after R1, a second line names it. Replay is a dry run; no Jira change appears. Seen live on R1 `a9a69b88` (main b92b452): "Run against Jira as it is today, every step would produce the same result. 8 Jira changes from this run already happened and would be skipped. Replay wrote nothing." Since #154 replay compares results without the step dependencies and reads the Epic text the way the worker does; on 5.46.0 a recalled memory in the draft-spec output made it read "step 1 would produce a different result".

### 10. Fork (16 s)

- **Off chat.** Still on R1. Type `0` in "Step number from the plan" and press Fork run.
- **Expect.** The panel loads the new run with the banner "This run is a fork", body "It was copied from an earlier run on this Epic, starting from step 0. The steps that depend on step 0 run again, and so does step 0 if it was given new input. Copied steps keep their results and their child issues, and their Jira changes are not made again. The earlier run is unchanged. To open it, use "Runs on this Epic" on the Timeline tab." With L1's dependencies only step 1 runs again: one new child (key **variable**). In the plan list, steps 0 and 2 read "copied from the earlier run, not run again" and step 1 reads "queued to run", then "running now", then "finished" (`planRowAfter`, offline). The "copied" hint needs the new run's `run.forked` event in the loaded event list; without it those rows read "finished". Seen live on 2026-12-07 (development 5.45.0): the fork `a17e40b1` of run `57789367` showed the banner above word for word, steps 0 and 2 "copied from the earlier run, not run again" with their old children PAY-98 and PAY-100, and step 1 "finished" with one new child, PAY-101. The fork finished within seconds, so "queued to run" and "running now" were not caught on screen; the panel switched to the fork by itself. The step number field already read 0.
- **Expect, finished banner.** Since #153 the "Run finished" banner of a fork counts only its new children. Seen live on fork `0d48379c` of `a9a69b88` (main b92b452): "1 new child issue was made: PAY-146. Each step that ran wrote its result as a comment on its own child issue. Open them from the Steps table. The copied steps kept the earlier run's child issues: PAY-135 and PAY-137. Ticket Conductor also added 2 comments to this Epic with the run report." (keys **variable**). On the first load it read "added 1 comment", because the memory comment lands about a second later; press Refresh once more before you film it. On 5.46.0 the banner listed the copied children as if they were new.

### 11. Compensating undo (20 s)

- **Off chat.** Procedure B on R1, dry run first, then the real call. Caption the shot "Development site only".
- **Expect.** On the board: R1's children Done with the label `conductor-rolled-back` (`CLOSE_STATUS_NAME`, `ROLLBACK_LABEL`), their step comments gone. The Epic status is unchanged, because no step in R1 moved it. The issues stay. The fork's copied steps point at the same children, so they show as closed too.
- **Seen live** on run `1145aa59` (TMG-1, development 5.67.0, 2026-12-09, procedure B): see the note there.

### 12. Accept the lesson (10 s)

- **Off chat.** Lessons tab, Accept on the lesson from shot 4. Film on 12-15 after shots 14 and 15 (chaos and playbook), which plan on the same project.
- **Expect.** Lozenge "Accepted", "1 vote". Seen live on development 5.54.0 (2026-12-08) with the Proposed lesson "Search refunds with a garbled query": "Accepted", "1 vote · confidence 0.80 · applies to this project · valid since 2026-12-08". Since #169 the Proposed lesson to accept is listed first, above any rejected ones. That lesson was rejected again after shot 13; the one still Proposed on PAY is "Search refunds with a broken query" (12-07).

### 13. Lesson, after (22 s)

- **Chat.** L1. Confirm the Plan split card only.
- **Expect, plan.** Three rows. L1 already has a check-deps step, so the accepted lesson moves it to the front instead of adding one: "Step 0: Check the payment capture dependency", "· Step 1: Find refund work already on this Epic", "· · Step 2: Draft the refund API", each "Not started" and "starts after you confirm the Dispatch run card". Under the plan, "Past lessons changed this plan" with 'Past lesson (this project): last run failed on step "Search refunds with a garbled query" (research), so moved the check-deps step to the front and made the other steps wait for it' (the step name is the lesson's, **variable**).
- **Expect, banner.** "Plan saved, not started", body "3 steps saved. No child issues have been created yet. The only change in Jira so far is one comment on this Epic about the plan. …".
- **Expect, card.** "Saving the plan already posted 1 comment on PAY-1 about how past lessons changed this plan. When the run starts, it will make 3 new child issues, 4 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave." (#159). The last row is "Add comment | PAY-1 (the Epic) | Which past lessons changed this plan | Already done".
- **Expect, Epic.** One comment: "[Conductor plan]", "A past lesson changed this plan before it was saved.", 'Past lesson (this project, confidence 0.80): Last run failed on step "Search refunds with a garbled query" (research), so moved the check-deps step to the front and made the other steps wait for it.', "The plan also reused 1 saved memory as a step constraint. The Memory tab of the Ticket Conductor panel on this Epic lists it." (#155).
- **Expect, Memory tab.** "Lessons that changed this plan" with the same past-lesson line, then the two decision lines from shot 2. Since both decisions are recalled (5.56.0), the Epic comment's last sentence will read "The plan also reused 2 saved memories as step constraints. The Memory tab of the Ticket Conductor panel on this Epic lists them." (`planCardSentence` in src/memory/lessonText.js; not seen live: run `52a73630` was planned on 5.54.0, when only `e24ad039` was recalled).
- **Seen live.** Every line above on run `52a73630` (development 5.54.0, 2026-12-08, lesson accepted in shot 12, then rejected). The Plan split card listed the steps one per line, not as JSON, and the agent had added the decision to step 2's input. The Rovo reply after saving named "Lesson 9e7fac3a" and "Decision e24ad039"; since #170 the router prompt says to quote lessons and memories by their text, not yet seen live. The dress rehearsal on 5.46.0 (run `b275baf4`) had the same three rows; its card read "This run has made 1 comment so far; …" and its Epic comment showed raw ids and Jira's JSON error, both fixed since.
- **Variable.** The Rovo reply wording.
### 14. Chaos counters (20 s)

- **Chat.** L6 (confirm Plan split only), then procedure C off camera, then L2. This is R3. Caption "Development site only".
- **Expect, card before dispatch.** "This run will make 1 new child issue, 2 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave."
- **Expect, header line.** `chaosSummary`: "Fault drill: 3 faults injected, 3 recovered automatically, 0 duplicate Jira writes." It appears only once a counter has moved. The kill heals when the watchdog retries the step, 12 to about 27 minutes after it started. Cut across that wait.
- **Seen live.** The header line above, word for word, on run `1145aa59` (development 5.63.0, 2026-12-09, decision 2), with the run Done and one child issue. On that run the line above it read "Jira changes: 4 written, 0 duplicates skipped, 1 retried.": the dropped duplicate was not counted as skipped. Since #182 it is, so expect "1 duplicate skipped" (not seen live). Check the counters off camera with the status body in procedure C before you wait.

### 15. Named playbook (12 s)

- **Chat.** L7 and confirm both cards; wait for R4 to reach Done. Then L8 and confirm the Plan split card.
- **Expect.** The second plan's graph is the two steps of R4, the second waiting for the first. The panel heading shows the goal without the `[Conductor playbook name]` line. No Confluence page. The Plan split card may list steps the agent made up: the server replaces them with the playbook's steps (seen on 2026-12-12, run `e56f8955` on TCS-1, see L8). Keep the card off screen or short, and cut to the panel. Send L8 once R4 reads Done: since the fix after production 2.13.0, a plan that names a playbook reads the project's memories fresh. Before it, a reuse sent within about a minute of the run finishing could miss the playbook (seen on production 2.13.0, 2026-12-12); if the panel shows steps other than R4's two, wait a minute and send L8 again in a new chat.
- **Variable.** If the agent asks for a playbook name, answer `refund-checks`. If the second plan shows the steps the agent made up instead of R4's, the name did not match; ask again with the exact name.

### 16. Assignee hint (10 s)

- **Off chat.** Open a research child of R1 or R2 after its step is done, then the Run tab header of the same run.
- **Expect.** One sentence, `routingHintSentence`: "Likely owner: NAME (assignee on N related issues)." or, when nobody is assigned, "Likely prior contributor: NAME (reporter on N related issues)." (**variable**; see decision 6). The research reasons read like "Mentions refund. Story, To Do." The comment ends "Source: built-in rules, no model call." Do not assign anyone. If the search names nobody, skip the spoken hint.

### 17. End card (8 s)

Made in the editor. No live step.

## Off-chat procedures (owner only)

The webtrigger secret and the webtrigger URL stay with the owner. Do not type either on camera, paste either into a chat with an agent, or commit either. Nothing below prints the secret.

### A. Variables and the webtrigger URL (evening of 12-14 or morning of 12-15)

```bash
forge variables set -e development CONDUCTOR_APP_ENV development
```

```bash
forge variables set -e development CONDUCTOR_FAULT_INJECTION development
```

DEV_WEBTRIGGER_SECRET was set again on 2026-12-09, because nobody had kept the earlier value and an encrypted variable cannot be read back (neither `forge variables list` nor the developer console shows it). If you no longer have that value either, make a new one in the terminal you will call from; it never leaves that terminal and Forge:

```bash
export DEV_WEBTRIGGER_SECRET=$(openssl rand -hex 24)
```

```bash
printf %s "$DEV_WEBTRIGGER_SECRET" | forge variables set -e development --encrypt --read-secret-value DEV_WEBTRIGGER_SECRET
```

Keep a copy in a password manager (`printf %s "$DEV_WEBTRIGGER_SECRET" | pbcopy`). Never set any of these three outside development.

Variables apply only after a deploy:

```bash
forge deploy -e development
```

Then run the pre-flight again. CONDUCTOR_LLM must still read `off`.

The webtrigger URL belongs to one installation: each site's install has its own URL and its own storage, so a URL from another site arms nothing on PAY. Put the demo site's URL straight into the terminal without printing it:

```bash
export WEBTRIGGER_URL=$(forge webtrigger list -e development -s one-atlas-wbha.atlassian.net -p Jira -f dev-dispatch --json --non-interactive 2>/dev/null | grep -o 'https://[^"]*' | head -1)
```

Check that both are set (lengths only; the secret made above is 48 characters): `echo ${#WEBTRIGGER_URL} ${#DEV_WEBTRIGGER_SECRET}`. If the list is empty, create one:

```bash
forge webtrigger create -e development -s one-atlas-wbha.atlassian.net -p jira -f dev-dispatch
```

If you kept the secret and the URL somewhere instead, read both into the terminal you call from without echoing them (paste the value on the empty line after each command, then press Return):

```bash
read -rs DEV_WEBTRIGGER_SECRET && export DEV_WEBTRIGGER_SECRET
```

```bash
read -rs WEBTRIGGER_URL && export WEBTRIGGER_URL
```

Every call below has the same shape. Only the body changes:

```bash
curl -sS -X POST -H "Content-Type: application/json" -H "x-dev-secret: $DEV_WEBTRIGGER_SECRET" --data @body.json "$WEBTRIGGER_URL"
```

Replies that mean something is not set up: 403 `{"error":"forbidden"}` (secret missing or different), `{"ok":false,"reason":"disabled"}` from undo (CONDUCTOR_APP_ENV is not `development` in the deployed build), `{"armed":false,"reason":"disabled"}` from a fault (the fault gate is closed).

### B. Undo R1 (shot 11)

This closes R1's children and deletes their step comments on the live site. That is the shot, and it needs your go-ahead on the day.

Dry run first. Body:

```json
{"undoRun": {"runId": "R1-RUN-ID"}}
```

Expect `"ok": true`, `"dryRun": true`, and a `compensations` list of closeIssue and recordRemovedComment items. Nothing is queued. Then the real call:

```json
{"undoRun": {"runId": "R1-RUN-ID", "dryRun": false}}
```

Expect `"queued"` equal to the number of compensations. A second real call queues nothing new. Wait for the effect queue to apply them (refresh the board), then film.

Seen live on 2026-12-09 (development 5.67.0, owner's go-ahead) on run `1145aa59`, TMG-1. The dry run listed three `recordRemovedComment` and one `closeIssue`, with `"cannotUndo": []` and `"irreversible": ["closed-child-remains", "kvs-memory-kept", "flight-recorder-append-only"]`. The real call answered `"queued": 4, "created": 4`. Read back through the Jira REST API afterwards: TMG-12 Done, resolution Done, label `conductor-rolled-back`, no comments; the run's two report comments on TMG-1 gone and the earlier runs' comments kept. A second real call was not tried live.

### C. Arm the chaos faults (shot 14)

After L6 is saved and before L2. The Rovo reply to L6 gives the run id: that is R3. Since #179 every body names R3, because the fault is stored on that run. Three calls, one body each:

```json
{"injectFault": {"type": "kill-worker", "runId": "R3-RUN-ID"}}
```

```json
{"injectFault": {"type": "duplicate-effect", "runId": "R3-RUN-ID"}}
```

```json
{"injectFault": {"type": "jira-429", "runId": "R3-RUN-ID"}}
```

Each should answer `{"armed": true, "id": "fault-1", "type": "…", "runId": "R3-RUN-ID"}` (ids fault-1 to fault-3). `{"armed": false, "reason": "run-required"}` means the body has no runId, `"run-not-found"` a wrong one, `"disabled"` a closed gate. With no stepId or requestKey field, each fault fires on the first matching step or write of R3 only, so other runs are not touched. Then send L2. Check the counters without filming:

```json
{"runId": "R3-RUN-ID", "statusOnly": true}
```

`run.budget.chaos` should list the three faults under `armed` before L2, and after the step has started `injected` should move and the faults move to `fired`. If `armed` is still full after the step has started, the fault did not reach the worker: decision 2's fallback.

On run `1145aa59` the duplicate and the 429 both fired on the run's first Jira write, the child issue, and were `healed` with `writes: 1` within a minute; the kill stayed unhealed until the watchdog's next full scan (:00, :15, :30, :45), so for most of the wait the panel reads "3 faults injected, 2 recovered automatically". That is expected, not the fallback.

### D. Stuck step (optional; fallback for decision 2)

No row in VIDEO.md films this today. It is the watchdog self-heal seen live on 2026-12-04.

```bash
forge variables set -e development CONDUCTOR_DEMO_STUCK_STEP 1
```

```bash
forge deploy -e development
```

`1` hangs step 0 once (`DEMO_STUCK_ENV_VAR`, `src/watchdog/demo.js`); a number of 2 or more picks that step. While it is set, every new run hangs once, so film nothing else. Start a one-step run (L6, then L2). The watchdog scans only on the :00, :15, :30 and :45 tick while a run is active, so the retry comes 12 to about 27 minutes after the step starts (21 minutes on 2026-12-04). Expect the step back on attempt 1 and Done, the hover "Queued to run again (retry 1)." until the worker picks it up and "Running again (retry 1)." while it reruns (plan row hints "queued to run again (retry 1)" and "running again (retry 1)"), and a Retry and a Self-heal marker in the flight recorder. Then clear it:

```bash
forge variables unset -e development CONDUCTOR_DEMO_STUCK_STEP
```

```bash
forge deploy -e development
```

### E. After filming on 12-15

```bash
forge variables unset -e development CONDUCTOR_FAULT_INJECTION
```

```bash
forge deploy -e development
```

Then the pre-flight. Expect CONDUCTOR_LLM `off`, no CONDUCTOR_FAULT_INJECTION, no CONDUCTOR_DEMO_STUCK_STEP. Keeping CONDUCTOR_APP_ENV `development` on development only enables the undo body and, together with the fault flag, the fault gate; it does nothing else in the code. Production is not touched by any step on this page.

## What this page does not cover

- The runs R1 to R4, the forked run, and their children are new live data. They are not in the 12-13 list, which was written before filming.
- The narration, the shot list, and the seconds live in VIDEO.md and were not changed by this page.
- No step here was rehearsed on the site when it was written. Since then these ran live ([docs/milestones.md](milestones.md) status log): L4, ending "Save the plan and start it." instead of saving only, as run `8fc9d5d6` on 2026-12-06 and again as run `b8ae342f` on 2026-12-07; and on 2026-12-07 (live rehearsal) L3 (both inputs), L1 saved and then L2, the fork of shot 10, and the starter chip. The rest of the expected text is from the code and from offline runs of it.
