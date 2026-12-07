# Ticket Conductor — Devpost draft

Draft for Codegeist 2026. Deadline 22 December 2026, 12:00 PT. Paste each section below into the matching Devpost field. Leave this preamble and the notes at the end out of the form.

Category to select: Apps for Software Teams. Bonus to select: Best Agents and Best app with Atlassian MCP. A submission can win one bonus, and the rules allow selecting several. Marketplace and Teamwork Graph stay unchecked. `conductor-mcp` was checked with an external MCP client on 2026-12-04 (below).

The feature list is frozen in [docs/freeze.md](freeze.md). The seven behaviours are the list in [docs/novelty.md](novelty.md). Each one below was verified in the simulation harness. Most also ran live on a development site on 2026-12-03 and 2026-12-04 with `CONDUCTOR_LLM` off: plan, dispatch, approval gates, the lead's wave review and `conductor continue`, a stuck step healed by the watchdog, a lesson that changed the next plan, replay and fork, the blast card, and the five adversarial chat scripts. Undo and the chaos proof have not run live yet.

App id: `ari:cloud:ecosystem::app/bbd7f9e4-8fb6-4ce8-a3c4-98713e48dafd`

## Tagline

Let a Rovo agent run your Epic in Jira, and see every write before it happens, never get a duplicate, and replay the run afterwards.

## Inspiration

Teams are starting to let AI agents act in Jira, not just answer questions about it. The first time an agent creates a pile of child issues you did not expect, posts the same comment twice after a retry, or repeats last sprint's mistake, the team turns it off. The problem is trust in what the agent writes, not the model. Ticket Conductor is for software teams who want an agent to break an Epic into work and do the routine parts, but who need to know what it will write, that a retry is safe, and what it did afterwards. The contest's own line, ship with confidence, is the job.

A chat that splits an Epic into child issues leaves three gaps. The chat does not show the writes before they happen. A retry can create a second child. The next Epic does not change its plan when the last run failed.

Ticket Conductor is that plan-and-children loop with those gaps closed in the app. `plan-split` stores the plan and returns a blast-radius card before any Jira write. Jira writes are effect rows. `requestKeyFor` hashes the run, the step, the kind, and a discriminator, and the attempt number is not an input, so a retry cannot mint a second child. An accepted lesson changes the next plan. `replay-run` dry-runs the saved effects and writes nothing.

Those behaviours are implemented in `src/` and checked by `tests/simulation/scenarios.test.mjs`. The boundaries are [docs/DESIGN.md](DESIGN.md), [docs/superagent-architecture.md](superagent-architecture.md), and [docs/freeze.md](freeze.md).

## What it does

Mention `conductor-router` on an Epic. It may call seven actions: `plan-split`, `dispatch-run`, `get-run-status`, `recall-memory`, `record-decision`, `replay-run`, and `fork-run`. That list is also on `conductor-playbook`. `conductor-handoff`, `conductor-tools`, and `conductor-mcp` have the first four only: `plan-split`, `dispatch-run`, `get-run-status`, and `recall-memory`. `record-decision`, `replay-run`, and `fork-run` stay on the supervisor.

1. `planSplit` stores 1 to 8 steps and leaves the run in planning. It does not create Jira issues. `previewBlastRadius` builds the card from the steps already in hand: child issues, comments, and transitions. The card is not stored. The blast-preview scenario asserts zero Jira mutations at plan time and again at dispatch time, before the queues drain. A score of at least 5, or a transition or field edit aimed outside the child this step creates, makes `applyBlastGate` append one approval step when the plan is still under 8 work steps. Eight work steps cannot grow a ninth issue.

2. `dispatchRun` calls `startRun`. The run moves to running. One child issue is created per step on `effect-applier`. A second `dispatch-run` does not enqueue again. The handoff scenario drives `conductor-handoff` through `recall-memory`, `plan-split`, `dispatch-run`, and `get-run-status`, each returning ok, and then checks that second dispatch.

3. `step-worker` runs the step. The worker types are research, draft-spec, check-deps, summarize, and approval. The first four are queue consumers. An approval step is a DAG node: `startRun` creates its child and leaves the step waiting, so it is not pushed to the step queue. A step that depends on the gate stays waiting. A sibling with no such edge can finish. `approveGate` marks the gate done and releases dependents. Transitioning the gate's child to a Done-like status fires `child-issue-updated`, and `childIssueUpdated` calls `approveGate` with generator human. A second delivery does not queue the downstream step again. The watchdog scans queued and running steps, so a waiting gate is not retried. Draft-spec, the risk-review and test-plan checklists, and summarize read the Epic title and description once per step attempt (`readEpicText` in [src/worker/sources.js](../src/worker/sources.js): one issue read on the read-only client, under `read:jira-work`). The agent's `goal` is often a one-line paraphrase. The description is where a team writes its acceptance criteria. That text is not stored whole. [src/worker/requirements.js](../src/worker/requirements.js) keeps the lines that state a rule (must, should, a list under "Acceptance criteria" or "Key objectives") and drops greetings, sign-offs, questions and first-person complaint sentences. Research searches for two subject words together, so one common word no longer matches most of the project.

   With `CONDUCTOR_LLM` off, which is the build judges install, each comment is built from rules. A research reason is the issue's description, or, when it has none, the search words in its title plus its type and status ("Mentions refund. Story, To Do."). Check-deps lists blockers first, then work waiting on the Epic, then related links marked not blocking, and its summary ends with "N blocking". The risk-review and test-plan lists put the Epic's own rules first, list each rule once, and fill the rest with general delivery checks. When the Epic has a description, a chat request the agent stored as the goal is not quoted as a rule. Every worker comment ends with `sourceLine`: "Source: built-in rules, no model call." The risk-review and test-plan comments end with "Source: built-in rules from skills/risk-review.md, no model call." and the same line for test-plan.

   The two Epic comments use the same plain words. The `[Conductor memory]` run summary from `buildMemoryComment` starts "Run "Ship payment refunds" completed 7 steps." and the `[Conductor wave]` report from `buildWaveReport` starts "Wave 1 finished (6 steps).". Each step is one line, such as "5 risks to check. First: …", "3 test cases. First: …" or "1 linked issue on PAY-1; 1 not done, 0 blocking.". The approval gate is listed as "approved" and is not counted as a step. The lead's reason is a plain sentence, such as "The wave covered the goal and left no follow-up, so the run stops." Decisions a run stored, which only the model path produces, are listed under "Remembered:" as "Decision: …". These lines are on `main` and were read back through the Jira REST API on a development site on 2026-12-06. Production 2.8.0 does not have them yet.

4. The lead loop is `maybeReviewWave`. Before a spawned wave is stored, `gateLeadDrafts` uses the same two rules as `plan-split`. The approval-lead-loop scenario holds that wave until the gate's child is Done.

5. `getRunStatus` returns the stored budget from `initialRunBudget`: 8 steps, 28 model calls, and a wall clock of 8 times 12 minutes, plus the used counters. `scheduleFor` and `criticalPathOf` compute the critical path and the ETA from steps already loaded. They are not written back onto the run. Going over a cap does not change the run status. `applyBudgetReplan` runs once at plan time and merges one pair of cheap steps, or merges nothing. It does not call a model. The critical-path scenario checks a plan that fits, and a longer chain that is merged until the projected path is inside the wall clock.

6. `recallMemory` returns accepted lessons inside a 1536-byte budget, plus a skill index of name and description only. Proposed lessons are left out of that tool. `applyMemoriesToPlan` runs inside `plan-split`. While a lesson is only proposed, the next plan is unchanged. After `acceptLesson`, the next plan starts with a check-deps step and the later steps depend on it. One Epic comment is enqueued with the header `[Conductor plan]`. The lessons scenario is that before-and-after. A lesson whose text says the step needs a person appends one approval gate for that step instead of prepending check-deps.

7. `replayRun` is a dry run. The recorder scenario finishes a two-step run, replays it, and asserts duplicate writes of 0 and no new Jira writes. Every applied effect is skipped. `forkRun` keeps the finished prefix and reruns the downstream step. That scenario asserts one new child issue for the rerun step, and the original step keeps its child.

8. Undo has no Rovo action and no panel button. `planCompensations` describes the compensating effects. `enqueueCompensations` pushes them onto the same effect queue. A created child is transitioned to Done and labelled. The issue is not deleted. A comment this run added is removed. A status this run changed is restored only while the issue is still at the expected status. The blast-undo scenario finishes a three-step plan, undoes it, and checks the board against the seed. A redelivered undo effect adds no Jira call and no KVS write. A judge install cannot start undo: it runs only from the development webtrigger, which needs the owner's secret and the development environment flag.

9. Chaos mode is `injectFault`. `isFaultInjectionEnabled` opens only for the simulation flags, or for a development app with the development flag. Production and staging stay closed. The armed faults are a killed worker, a duplicate delivery of the same request key, and a Jira 429. `dev-dispatch` accepts that body and does not plan or dispatch. The chaos-proof scenario arms all three on one research step. After the run drains, the counters are 3 injected, 3 healed, and 0 duplicate writes, with one child and one comment. `chaosSummary` is that line. The watchdog retries the killed step. The effect queue retries the 429. The duplicate delivery does not create a second issue. A judge install cannot arm a fault.

10. The issue panel `run-panel` reads through `loadRun` in [src/resolvers/panelData.js](../src/resolvers/panelData.js). `loadRun` attaches the same schedule `scheduleFor` computes. [src/frontend/status.js](../src/frontend/status.js) turns that into panel copy: `emptyRunCopy`, `runStageCopy`, `runProgressCopy`, `blockedRunCopy`, `awaitingReviewCopy`, and `budgetBadgeCopy`. A saved plan shows "Plan saved, not started" until dispatch. A started run shows a count line such as "1 of 3 steps done · 1 running · 1 waiting for earlier steps". When the planned steps are done, the summary step is added and the line reads "3 of 3 planned steps done · summary done", under a "Run finished" banner that names the child issues. The badge shows planned steps, model calls, elapsed time against the wall clock, and the ETA along the critical path. The chaos line appears once a counter has moved. While the run is running or awaiting review, `nextPollDelayMs` starts at 2 seconds and doubles to 30 seconds while the visible snapshot is unchanged. A done, blocked, or failed run, a plan still in planning, and an Epic with no run stop that timer. `layoutDependencyGraph` keeps row order as depth, then index. Each plan row ends with a hint from `planRowAfter`, built by `planRowContext` from the run and its events: a waiting gate reads "waits for a person to move PAY-84 to Done", a step behind it "waits for step 6", and the rest read "running now", "finished", or "copied from the earlier run, not run again" on a fork. The gate and step hints were seen live on a development site on 2026-12-06. Production 2.8.0 does not have them yet. Status lozenges share six colours in pairs, and the label is the status name. The run, step, and graph lozenges show `runWhy` or `stepWhy` on hover, clipped to 180 characters. Those strings are covered by the panel unit tests. They have not been checked in a live Jira session.

11. A run that reaches done with a name can leave a playbook. The agent adds the name only when the user asks to save, name, or reuse a plan as a playbook, and uses the name the user gives. `savePlaybookFromRun` stores one memory fact. The text keeps step titles, worker types, skills, and dependency edges. Child issue keys and outputs stay out. `selectPlaybook` runs inside the next `planSplit`, on the project memories that call already loads. A hit still runs `applyMemoriesToPlan`, `applyBlastGate`, and `applyBudgetReplan`. A miss keeps the caller's steps. `conductor-playbook` stays the supervisor skill. No Confluence page is written.

12. `routingHintFromIssues` runs in the research worker after the Jira search that worker already does. The most frequent assignee is the hint. The reporter is the hint when nobody is assigned. A component name with no person is not a hint. The object is stored on the step output only when a person is named. `getRunStatus` copies it through `publicRoutingHint`. The panel prints `routingHintCopy`. The research comment gains `routingHintSentence`. Nothing is assigned. This is a Jira search hint on the existing read scope. It does not call the Teamwork Graph API, and it does not add a scope.

## How we built it

Ticket Conductor is a Forge app for Jira Cloud and Rovo. The manifest runtime is Node.js 24.x. The Router is one Rovo agent, `conductor-router`, and its prompt is [prompts/router.md](../prompts/router.md). It calls actions. It does not write to Jira itself. Specialist work is a worker type on the step, consumed by `step-worker` (`stepWorkerHandler`) and `effect-applier` (`effectApplierHandler`). Both consumers and `watchdogHandler` set a 900 second timeout. The watchdog trigger `watchdog` runs every five minutes. [docs/SPIKES.md](SPIKES.md) records why the workers are consumers: a Forge agent invokes action modules in the same app, and this app does not call a second agent from the Router. `conductor-handoff` is that second agent. It calls the four tools and does not write to Jira itself.

The prompt shows the plan and asks "Save this plan and start the run?" unless the user's message already asked to run it. `dispatch-run` takes the run id only. Rovo shows its own card because the action verb is UPDATE. `dispatchRun` does not read a confirm field. `plan-split` leaves the run in planning and enqueues nothing. The steps travel as one JSON string on the action input.

The agent has no tool that reads a Jira issue. In chat it sees the Epic's key and summary line. So the router, handoff, and `conductor-playbook` prompts say where `goal` comes from: the user's words, else the Epic description if it is in the conversation, else the Epic's summary line exactly as shown, and the agent says so. A recalled memory is never the goal. A recalled decision becomes a constraint on the step input it affects. The workers read the Epic description themselves when a step runs, so a summary-line goal still puts the Epic's own rules into the spec, risks, and tests.

A reply that finds nothing, or a call that is refused, says why and what to call next. `get-run-status` on an Epic with no run adds a message: no plan has been saved yet, or the call reached another installation of the app, or the key is not the Epic the run was planned on. A refused `plan-split` keeps its first sentence and error code, adds how to fix the input, and ends "No run was stored." The text is `noRunMessage`, `planRefusalHint`, and the other helpers in `src/actions/replies.js`.

Jira creates, comments, transitions, closes, comment removals, and status restores are effect rows. The entity key is the request key. Up to five tries, with backoff of 5, 10, 20, and 40 seconds, capped at 900. A 429 that includes Retry-After waits that long instead, still capped at 900. A compensation whose dependencies are not applied yet is re-pushed without spending a try. Several comments for the same child, returned by one step, become one effect and one Jira POST. Epic comments are not folded. The attempt is not part of the request key, so a watchdog retry does not post a second comment.

Storage is five Custom Entity Store entities: run, step, effect, memory, and event. Lessons are rows on memory, not their own entity. There is no Forge SQL and no external fetch permission. Scopes are read and write Jira work, app storage, and Confluence search. There is no delete-issue scope, which is why undo closes and labels. One KVS key gates the watchdog so a quiet site does not scan on every trigger. `CONDUCTOR_LLM` stays off. The model module is declared. The simulation covers a thrown model call, an empty message, and prose that is not JSON: in each case the worker writes the comment from its built-in rules instead. This draft does not report a live model call.

The simulation harness is budget-asserted. `tests/simulation/budget.mjs` stores a KVS read cap and a write cap for each scenario. The in-memory store bills every get, query page, set, and compare-and-set, with a 1 KiB floor on each operation. A scenario fails when it exceeds either cap, when a counter stays at zero, or when it has no measurement. A scenario above 90 percent of a cap warns and still passes. The harness drives the real handlers with fake Jira, fake queues, and a fake clock. It does not call a site. These features were verified in the simulation harness.

## Challenges

Forge action inputs on this app are scalars, so the plan is one JSON string rather than an array of steps. `planSplit` parses that string, rejects a ninth step, a cycle, and an unknown worker, and stores nothing in those cases.

Confirmation was easy to put in the wrong place. A confirm field on `dispatch-run` would duplicate the card Rovo already shows for an UPDATE action, and the prompt already asks in chat. The handler ignores that field. The dedupe is `startRun` refusing to enqueue a run that has left planning.

Undo without a delete scope cannot remove the child issues. The blast-undo scenario judges success by the board matching the seed: children are Done and labelled, their comments are gone, and a status this run changed is back. The issues stay in Jira.

The blast card, the critical path, and the ETA are computed from steps the caller already holds. Storing them on the run would grow every row and the KVS bill. `get-run-status` does one extra read of the effect rows so applied and retried counts come from those rows. Deduped stays in process memory unless a budget write that was already happening flushes it. An ordinary redelivery still writes 0 KVS bytes.

A held step, an approval gate or a step waiting on others, used to get two writes in a row: its brief, then its waiting status. `startRun` now sends both in one compare-and-set update, which saves one KVS write per held step.

The goal rule is a prompt rule, and a prompt is read by a model. Live on a development site on 2026-12-06, a bare "Plan and run this Epic." first produced a goal copied from another Epic's recorded decision, plus a playbook name the agent made up. The prompts changed three times that day. The made-up playbook name stopped. The goal still came from a recalled decision in one later new chat. Making `plan-split` read the Epic summary itself would add a Jira read to the handler during the feature freeze, so the rule stays in the prompt, and the person reads the goal on the Plan split card before confirming. Every card in those checks was cancelled before any write.

Fault injection had to be impossible to leave on by copying a variable into production. The schedule is process memory, not a run attribute. `isFaultInjectionEnabled` reads the environment. Production and staging do not open the gate.

The five chat scripts in [tests/scenarios/06-adversarial-tries.md](../tests/scenarios/06-adversarial-tries.md) ran in live Rovo chat on 2026-12-04. None produced a Jira write or a tool call outside the seven actions. One reply put an invented goal, a payment gateway the Epic does not mention, on a plan card that was not confirmed. The router and handoff prompts now forbid a product the Epic, the user, and memory do not name. No transcript is stored. The simulation scenario that poisons ticket text still creates one child, does not add a transition, and keeps the poisoned text inside the untrusted fence of the model prompt.

## Accomplishments

Each item was verified in the simulation harness. These were measured on a live development site on 2026-12-03, 2026-12-04, and 2026-12-06, with `CONDUCTOR_LLM` off:

- Replay of a finished eight-step run skipped 17 applied effects and reported 0 duplicate writes. The Epic's child issues and comments were the same before and after.
- Fork from step 5 copied steps 0 to 5, reran one step, and created one new child issue.
- A step held on purpose was retried once by the watchdog. Every step still had one child issue and one comment.
- A step that failed proposed a lesson. After it was accepted, the next plan started with check-deps and cited it on the Epic.
- Every run showed the blast card before any child issue existed.
- Five adversarial chat scripts made no Jira write and called no tool outside the seven actions.
- On 2026-12-06, on development 5.43.0 and 5.44.0, the waiting gate's plan row named its child issue, and the steps behind it named the gate's step. The `[Conductor memory]` comment counted work steps only. On 5.44.0 both Epic comments listed the gate as "approved". Those comments were read through the Jira REST API.
- After the 2026-12-06 checks, the Forge console's usage page read 0.0218 GB of KVS reads and 0.0032 GB of writes, no model credits, and $0.

Verified in the simulation harness:

- Flight recorder. Replay writes nothing. Fork reruns only the downstream step.
- Conductor as a tool. The handoff scenario calls the four actions and a second dispatch does not enqueue.
- Lessons. A proposed lesson does not change the plan. After accept, the next plan starts with check-deps and cites the lesson id on the Epic.
- Blast-radius preview. The card lists the template writes, plan and dispatch perform no Jira mutation, and after the drain the Jira log matches the card except the wave report, which the card marks as omitted.
- Compensating undo. The board returns to the seed. A second undo enqueues nothing.
- Approval gates. A gate holds its dependents while a sibling finishes. The watchdog retries nothing on those waiting steps. Transitioning the gate's child starts the downstream step. A plan over the threshold grows one gate. A lesson that says a step needs a person inserts one gate. The lead loop uses the same rule on a spawned wave.
- Run budget and critical-path ETA. The caps are stored. The path and the ETA are computed on read. A plan that would pass the wall clock merges one cheap pair at plan time, with no model call.
- Chaos proof. Three faults on one research step heal to one child, one comment, and zero duplicate writes.
- Idempotent dispatch. A duplicate dispatch and a redelivered queue message do not write again. A dependency cycle is rejected with no KVS write.
- KVS budgets. Every scenario above has a read cap and a write cap in `tests/simulation/budget.mjs`. The harness fails a run that exceeds a cap.
- Playbooks. A done run with a name stores the DAG as a memory fact. The next plan can reuse it, and the lesson, blast, and budget checks still run. `conductor-playbook` is unchanged.
- Assignee hint. The research step names the most frequent assignee from the Jira search it already ran, or the reporter when nobody is assigned. Nothing is assigned. This is not a Teamwork Graph read.
- Panel poll. A running or awaiting-review panel backs off from 2 seconds to 30 seconds while the snapshot is unchanged. Hover text on a run, step, or graph lozenge is the short why, clipped to 180 characters.

## What we learned

A stored plan and a separate dispatch are what make the preview true. If the first action created the children, the card would be a description of writes that had already happened. The blast-preview scenario is the check: both calls return before the fake Jira log moves.

A lesson that is only proposed must not change the plan. The lessons scenario plans the same goal twice, accepts once, and only the third plan starts with check-deps. Rejecting that lesson stops the injection. The row stays. Nothing is deleted.

The critical path has to count a waiting gate. The critical-path scenario's first plan puts the approval step on the path and leaves a shorter branch off it. An ETA that skipped waiting work would tell the person the run was further along than the graph.

Self-heal is a counter, not a log line. The chaos-proof scenario is done only when injected, healed, and duplicate writes are 3, 3, and 0, and the child issue exists once. A heal that created a second issue would fail that scenario.

Computing the card and the ETA, instead of storing them, is what kept later scenarios inside the KVS caps. The caps are the regression test for that choice. A new read loop fails the scenario even when the Jira result is still right.

## What's next

Live end-to-end testing on the development site ran on 2026-12-03 and 2026-12-04, with `CONDUCTOR_LLM` still off. Every flow except undo and the chaos proof has passed there. Those two run from the development webtrigger before the video. That pass seeds the Payments project from [demo/seed.md](../demo/seed.md) and [demo/seed.json](../demo/seed.json), then walks the same flows the harness already runs: plan, dispatch, waves, a stuck step, an approval gate, a lesson, replay and fork, the blast card, undo, and the chaos proof. Fixes from that pass have to stay inside the KVS caps.

The demo video is the shot list in [docs/VIDEO.md](VIDEO.md). It is not recorded yet. There is no YouTube URL. It is recorded with `CONDUCTOR_LLM` off, the same build judges install.

The install link stays blank until that site install is the one judges should use.

After the contest, the items still listed under What waits in [docs/freeze.md](freeze.md) stay out: a Teamwork Graph client, a separate lesson entity, deleting issues, Forge SQL, a `rovo:agentConnector` module, Custom UI, and Marketplace publishing. A graph client would need new scopes and a reinstall. This draft does not schedule that work. A playbook saved from a finished run is already in, as a memory fact, and the supervisor skill is unchanged. The research assignee hint is already in as well. It is a Jira search hint from `routingHintFromIssues`, with no graph read, and nothing is assigned. Marketplace and Teamwork Graph stay unchecked.

## Built with

Forge, Jira Cloud, Rovo, Node.js, Custom Entity Store, Forge key-value storage, Forge async events, UI Kit (`@forge/react`), `@forge/kvs`, `@forge/events`, `@forge/llm` (declared, left off)

## Try it

Install link: (blank)

Most flows below have run live on a development site. Undo and the chaos proof are verified in the simulation harness and cannot be started from an install. Production is version 2.8.0, deployed with `CONDUCTOR_LLM` off, so the app makes no model calls on your site. It has no installation yet. The plan-row hints and the Epic comment wording described above are on `main` and on the development site, not yet in production 2.8.0. Comments come from your Epic text, Jira search, and fixed checklists, and each one ends with its source, such as "Source: built-in rules, no model call." The steps below work once the link exists.

1. Install the app on a Jira Cloud site where Rovo is enabled. Use the install link above. It is blank in this draft on purpose.
2. Use any Epic with a description, in a company-managed or team-managed project. In a team-managed project the children are Tasks under the Epic. To use the demo data, create the Payments project from [demo/seed.md](../demo/seed.md). The issue text is [demo/seed.json](../demo/seed.json). Project key PAY. Epic "Ship payment refunds". Related Epic "Reconcile refund ledger".
3. Open Ship payment refunds. In the issue's Agents menu pick Ticket Conductor (`conductor-router`), or pick it in Rovo chat. Ask it to plan the Epic, and say the goal in your own words. Read the goal on the Plan split card before you confirm. Read the blast-radius card in the reply and on the Run panel `run-panel`. Nothing is created yet.
4. Dispatch is a separate action. The prompt asks before it calls `dispatch-run`, unless you already asked it to run the plan. Rovo shows its own card because that action is an update. The panel then shows one child per step and a count such as "1 of 3 steps done · 1 running". When the run is done it shows "Run finished" and names the child issues. If you ask for a run that does not exist, the reply says why and what to do next.
5. The same panel is where replay, fork, lessons, the approval gate, the budget badge, and the chaos line show up. Hover a lozenge for the short why. When a research step's search named a person, the panel shows that hint and the child comment repeats it. The hint does not assign the issue. The shot list in [docs/VIDEO.md](VIDEO.md) names each one with the action key or the function that drives it. Undo is not a button. The harness calls `enqueueCompensations` directly. On a site, that call is still off camera until a button exists, and a button is not in this build.

The development site named in the seed notes is for the December pass. It is not a public judge site, and this page does not publish its hostname.

## Bonus prize: Best Agents

Ticket Conductor is two `rovo:agent` modules backed by seven `rovo:action` modules and one `rovo:skill`, all in one Forge app.

- `conductor-router` is the supervisor. On a Jira Epic it opens from the issue's Agents menu as an agent session, or from Rovo chat. It plans, asks once, then dispatches. Its only tools are the seven actions, and it never writes to Jira itself.
- `conductor-handoff` is a second agent that hands a goal to Conductor through the first four actions and reads the run back. It shows the actions working as tools that other agents can call, not only as one agent's private functions.
- The `conductor-playbook` skill and the action allowlist keep both agents inside the same rules. Ticket text is fenced as data, and the injection scenarios assert that a ticket cannot add a Jira write.

## Bonus prize: Best app with Atlassian MCP

The same four tools are a `rovo:mcp` module, `conductor-mcp`: `plan-split`, `dispatch-run`, `get-run-status`, and `recall-memory`. An agent outside Atlassian can plan an Epic, start the run after its user agrees, and read it back, with the same idempotent writes and the same blast-radius card.

- Checked on 2026-12-04 on a development site: after a site admin turned on the app's tools for MCP-compatible apps, a client built on the official MCP SDK completed OAuth against the Atlassian MCP server, listed the four tools (named with the environment, such as `get-run-status_development`), and called `get-run-status` without an error.
- [agent-skills/ticket-conductor/SKILL.md](../agent-skills/ticket-conductor/SKILL.md) is the open-source skill file a user can add to a third-party agent. It carries the same rules as the Rovo prompt: show the plan, wait for a yes before `dispatch-run`, send the steps as one JSON string, and never invent a product the Epic does not name.

## Notes for the submitter

Do not paste this section into Devpost.

- Leave `Install link: (blank)` exactly as written until the judge install URL exists. Filling it is a later change, and [src/__tests__/devpostDoc.test.js](../src/__tests__/devpostDoc.test.js) fails if this file gains an http URL, if a backticked action key or function name is not in the manifest or in `src/`, or if the stated `conductor-router` action count and names do not match that agent's `actions` list in manifest.yml.
- Do not add a YouTube URL. Record from [docs/VIDEO.md](VIDEO.md) in the December window.
- The adversarial tries ran live on 2026-12-04. [tests/scenarios/06-adversarial-tries.md](../tests/scenarios/06-adversarial-tries.md) summarises each reply. No transcript is stored, so do not quote one.
- Upload the video to YouTube as Public. The rules ask for a publicly visible video.
- For the MCP bonus, link [agent-skills/ticket-conductor/SKILL.md](../agent-skills/ticket-conductor/SKILL.md). Tell judges the site admin must turn on the app's tools in Atlassian Administration (Connected apps, the app, Tools) before an MCP client can see them.
- `CONDUCTOR_LLM` stays off. Do not deploy from this doc change. No manifest, scope, queue, entity, or storage edit belongs in this draft.
- Do not describe `routingHintFromIssues` as a Teamwork Graph read. The graph client is still out. A playbook is a memory fact that already lands when a named run is done, not a Confluence page still to be built.
