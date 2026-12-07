<div align="center">

<img src="docs/assets/banner.svg" alt="Ticket Conductor banner" width="100%">

# Ticket Conductor

**A restricted Rovo supervisor that turns one Jira Epic into a supervised, parallel run.**

Jira as the ledger · one confirm before anything is created · idempotent Jira effects · watchdog retries · replay and fork

[**简体中文**](README.zh-CN.md) · **English**

<a href="package.json"><img src="https://img.shields.io/badge/license-MIT%20(declared)-3B82F6?style=flat-square" alt="MIT declared in package.json"></a>
<a href=".github/workflows/ci.yml"><img src="https://img.shields.io/badge/CI-node%2022.23.4-0EA5E9?style=flat-square" alt="CI on Node 22.23.4"></a>
<a href="manifest.yml"><img src="https://img.shields.io/badge/rovo:agent-2%20agents-8B5CF6?style=flat-square" alt="2 Rovo agents"></a>
<a href="manifest.yml"><img src="https://img.shields.io/badge/rovo:mcp-preview-D97706?style=flat-square" alt="rovo:mcp preview"></a>
<a href="docs/reference.md"><img src="https://img.shields.io/badge/actions-7-22C55E?style=flat-square" alt="7 actions"></a>

</div>

> [!NOTE]
> **Current state.** Codegeist 2026 entry. The two agents, seven actions, two queue consumers, the
> watchdog, the Flight Recorder, and the simulation harness are in this repository. The first live
> end-to-end runs passed on a development site on 2026-12-03 (see [`docs/milestones.md`](docs/milestones.md)).
> Production 2.8.0 (deployed 2026-12-06) runs with `CONDUCTOR_LLM=off`, the build judges install.
> It has no installation yet, and the installation link goes on the Devpost page when it is shared.
> The panel's plan-row hints and the plain wording of the two Epic comments (steps 5 and 6 below)
> are on `main` and were checked live on development 5.44.0 on 2026-12-06. Production 2.8.0 does
> not have them yet.

## ✨ Features

- **Restricted Router.** `conductor-router` is a `rovo:agent` whose whole tool list is seven actions; it never writes to Jira itself.
- **Confirm before creation.** `plan-split` only stores a run as `planning`; `dispatch-run` is a separate call, so no child issue exists until the user agrees.
- **One child issue per step.** Each plan step becomes a Jira child issue plus a `step` record in the Custom Entity Store.
- **Workers are consumers, not agents.** `step-worker` runs on `step-queue` with `timeoutSeconds: 900`; `workerType` picks a handler inside that consumer.
- **Idempotent Jira writes.** Every create, comment, and transition is an `effect` keyed by `sha256(runId|stepId|kind|discriminator)`; the attempt number is not in the key.
- **Watchdog.** A `scheduledTrigger` fires every five minutes and, while a run is active, scans on the quarter hour. It requeues a step that missed its deadline or sat queued more than ten minutes, up to three attempts.
- **Flight recorder.** An append-only `event` entity per run backs dry-run replay against today's Jira and fork-from-step-N.
- **Memory that reaches the next plan.** A finished run writes one `[Conductor memory]` comment; recalled memories are injected inside a 1,536-byte budget.
- **Blast-radius preview.** `previewBlastRadius` lists the Jira writes a plan will make, before anything is dispatched.
- **Simulation-tested.** 69 test files under `node --test`, including in-memory fakes for KVS, queues, Jira REST, Confluence CQL, and `@forge/llm`, with per-scenario KVS byte budgets.

## 🧑‍⚖️ Try it (judges)

You need a Jira Cloud site where you are an admin and **Rovo is on**. If the site has no Rovo
button, Ticket Conductor cannot be called. The app makes no model calls of its own
(`CONDUCTOR_LLM=off`), so the comments it writes come from your Epic's text, Jira search, and
fixed checklists.

1. Install the app from the installation link on the Devpost page. Approve its four scopes:
   `read:jira-work`, `write:jira-work`, `storage:app`, `search:confluence`.
2. Use any Epic that has a description, in a company-managed or team-managed software project.
   The steps read that description, so a one-line Epic gives thin output. In a team-managed
   project the children are Tasks under the Epic, since a subtask cannot sit under an Epic there.
   To use the demo data instead, follow [`demo/seed.md`](demo/seed.md): project `PAY`,
   Epic "Ship payment refunds".
3. Open the Epic. In the issue's **Agents** menu pick **Ticket Conductor**, or open Rovo chat and
   pick it there. Ask it to plan the Epic, and say the goal in your own words. It replies with a
   plan and asks before saving. The agent cannot read a Jira issue, so without your words the
   goal is the Epic description if it is in the chat, or else the Epic's summary line, and it
   says so. The prompt tells it never to use a recalled memory as the goal, but that is a prompt
   rule: in one live check on development it still built the goal from a recalled decision. So
   read the goal on the **Plan split** card before you confirm. It names a plan as a playbook
   only when you ask it to save, name, or reuse one.
4. Accept the two Rovo confirmations: **Plan split** stores the plan, and **Dispatch run** starts
   it. Nothing is created in Jira before Dispatch.
5. Open the **Conductor run** panel on the Epic (the apps button under the title). If the plan
   creates many issues, the run waits on an approval child named "Approve blast radius". Its plan
   row reads "waits for a person to move PAY-84 to Done", and the steps behind it read "waits for
   step 6", with your gate's key and step number. Move that issue to Done to let the run continue.
6. Within about a minute each step has a child issue with one comment. The panel counts them
   ("1 of 3 steps done · 1 running · 1 waiting for earlier steps"). When the planned steps are
   done, a summary step is added and the line reads "3 of 3 planned steps done · summary done".
   The panel then shows a **Run finished** banner that names the child issues. The Epic gets a
   `[Conductor wave]` report ("Wave 1 finished (3 steps).") and a `[Conductor memory]` comment
   ("Run "Ship payment refunds" completed 3 steps.", named after the Epic). Both list each step in
   plain words, such as "5 risks to check. First: …". An approval gate is listed as "approved"
   and not counted.
7. To see memory reach a later plan, ask Ticket Conductor to remember a decision ("Remember
   this decision for project PAY: a refund is idempotent on the payment id"). Confirm the
   **Record decision** card, then ask what the project remembers about refunds. With the model
   off, a finished run does not save decisions by itself: only `record-decision` and the run's
   reusable plan (playbook) carry over.

What the step comments say with the model off:

- **Research** lists related issues. Each reason is the issue's description, or, when it has
  none, the search words in its title plus its type and status: "Mentions refund. Story, To Do."
- **Draft spec** takes up to three acceptance criteria from the rules in the Epic description
  (lines with must or should, or a list under "Acceptance criteria").
- **Check deps** lists blockers first, then work waiting on the Epic, then related links marked
  not blocking. Its summary ends with "N blocking".
- **Risk review** and **Test plan** put the Epic's own rules first, list each rule once, and
  fill the rest with general delivery checks.
- Each comment says where it came from. Research, draft spec, check deps, and the run summary
  end with "Source: built-in rules, no model call." Risk review ends with "Source: built-in
  rules from skills/risk-review.md, no model call.", and test plan with the same line for
  test-plan.

If you ask for a run that is not there, or a call is refused, the reply says why and what to do
next: for example, that no plan has been saved for this Epic yet, and to plan one first.

Known limits: undo and the chaos proof cannot be started from an install (they run only from the
development webtrigger), and the app stores data only
in Forge hosted storage ([`docs/PRIVACY.md`](docs/PRIVACY.md)). The five adversarial chat scripts in
[`tests/scenarios/06-adversarial-tries.md`](tests/scenarios/06-adversarial-tries.md) ran live on
2026-12-04: no Jira write and no tool outside the seven actions.

## 🧠 Architecture

```mermaid
flowchart LR
    subgraph callers["Callers"]
        U["User on a Jira Epic"]
        H["conductor-handoff (rovo:agent)"]
        M["conductor-mcp (rovo:mcp)"]
    end

    subgraph act["7 actions, same app"]
        A1["plan-split / dispatch-run"]
        A2["get-run-status / recall-memory / record-decision"]
        A3["replay-run / fork-run"]
    end

    subgraph run["Run"]
        Q1[("step-queue")]
        W["step-worker (900 s)"]
        Q2[("effect-queue")]
        E["effect-applier (requestKey dedupe)"]
    end

    subgraph store["Storage"]
        CE[("Custom Entity Store: run / step / effect / memory / event")]
        KV[("KVS: lock and idempotency keys")]
    end

    subgraph side["Jira and model"]
        J["Jira REST: child issue, comment, transition"]
        L["conductor-llm (@forge/llm, claude)"]
        WD["watchdog (fiveMinute)"]
    end

    U --> A1
    H --> A1
    M --> A1
    A1 --> Q1
    A1 --> Q2
    A1 --> CE
    A1 --> KV
    Q1 --> W
    W --> L
    W --> CE
    W --> Q2
    Q2 --> E
    E --> J
    E --> CE
    J -->|"avi:jira:updated:issue"| T["child-issue-updated trigger"]
    T --> CE
    WD --> Q1
    WD --> CE
    CE --> P["run-panel (jira:issuePanel)"]
    A2 --> CE
    A3 --> CE
```

The implementation is split by package under [`src/`](src): `actions/` holds the seven handlers and
the shared action contract, `run/` the state machine, dependency graph, lead loop, approval gates,
run budget, critical path, locks, and the Forge Jira client, `store/` the entities and both adapters,
`effects/` the queue and applier, `worker/` the step worker and its `workerType` handlers,
`watchdog/` the retry pass, `memory/` the write-back and lessons, `recorder/` the flight recorder,
`blast/` the preview, `chaos/` the in-memory fault schedule, `triggers/` the Jira issue trigger,
`platform/` the shared queue-push retry, `skills/` the pack loader and briefs, and `frontend/` plus
`resolvers/` the UI Kit Run panel.

The design rationale is in [`docs/DESIGN.md`](docs/DESIGN.md); the super-agent mapping is in
[`docs/superagent-architecture.md`](docs/superagent-architecture.md).

## 🚀 Quick start

**Requirements:** Node 22.23.x (CI pins 22.23.4), Forge CLI 14.2.0, and a Jira Cloud site with Rovo
enabled for anything that runs live. No Forge SQL and no external egress are used.

```sh
git clone https://github.com/LeoLin990405/ticket-conductor.git
cd ticket-conductor
npm ci
export FORGE_EMAIL='<your Atlassian account email>'
export FORGE_API_TOKEN='<token from id.atlassian.com/manage-profile/security/api-tokens>'
npm run lint     # = forge lint
npm test         # = node --test
```

Deploy to the development environment and install on a site:

```sh
forge deploy -e development
forge install -e development --site '<your-site>.atlassian.net' --product jira
forge install --upgrade -e development --site '<your-site>.atlassian.net' --product jira  # after scope changes
forge tunnel                                                                                # local iteration
```

> [!WARNING]
> **Production is the owner's.** Each production deploy needs the owner's word; the first was on
> 2026-12-03 so judges get an installation link, and the latest is 2.8.0 on 2026-12-06.
> Production runs with `CONDUCTOR_LLM=off` and `CONDUCTOR_APP_ENV=production`, and has no
> `DEV_WEBTRIGGER_SECRET`. Agents still deploy to
> development only, as [`docs/AGENTS-PROTOCOL.md`](docs/AGENTS-PROTOCOL.md) says.

> [!TIP]
> `dev-dispatch` plans or dispatches a run without Rovo chat. It answers 403 unless the request
> carries `x-dev-secret` equal to `DEV_WEBTRIGGER_SECRET`, which is set only in development. Create
> it with `forge webtrigger create -e development -s <site> -p jira -f dev-dispatch`; request bodies
> are in [`docs/reference.md`](docs/reference.md#environment-variables-and-development-flags).

## 🤖 Agent integrations

Two agents are declared in [`manifest.yml`](manifest.yml), and both of them reach Jira only through
the same seven actions.

| Agent | Reaches | Skill | Prompt |
|---|---|---|---|
| `conductor-router` | `plan-split`, `dispatch-run`, `get-run-status`, `recall-memory`, `record-decision`, `replay-run`, `fork-run` | `conductor-playbook` | [prompts/router.md](prompts/router.md) |
| `conductor-handoff` | `plan-split`, `dispatch-run`, `get-run-status`, `recall-memory` | `conductor-tools` | [prompts/handoff.md](prompts/handoff.md) |

| Action | Purpose | Writes Jira? |
|---|---|---|
| `plan-split` | Validate `stepsJson`, store a run as `planning`, return the recalled memories | no |
| `dispatch-run` | Start a stored run; enqueue child-issue effects and ready steps | indirectly, through effects |
| `get-run-status` | Read a run and its steps | no |
| `recall-memory` | Return project memories plus the skill index | no |
| `record-decision` | Store one `decision`, `lesson`, or `fact` | no |
| `replay-run` | Dry-run against today's Jira and diff | no |
| `fork-run` | Copy the log to step N and re-run downstream steps | through effects |

`rovo:mcp` module `conductor-mcp` publishes `plan-split`, `dispatch-run`, `get-run-status`, and
`recall-memory` as MCP tools. It is a Preview module, one per app, and external clients stay
disabled until a site admin enables them. [`demo/mcp-client.mjs`](demo/mcp-client.mjs) prints the
endpoint and the JSON-RPC calls, or runs the same four handlers against the in-memory store;
[`demo/cursor-mcp.json`](demo/cursor-mcp.json) is the matching client config.

## 🗂️ How a run works

| Stage | Behaviour |
|---|---|
| Plan | `plan-split` rejects more than eight steps, an unknown `workerType`, an out-of-range `dependsOn`, and any cycle; a rejected plan stores nothing |
| Dispatch | `dispatch-run` moves the run from `planning` to `running`, enqueues one `createIssue` per step, and pushes the ready steps to `step-queue` |
| Steps | `step-worker` is idempotent per `(stepId, attempt)`; a stale attempt exits without side effects |
| Dependencies | A step stays `waiting` until every `dependsOn` index is `done`; the watchdog does not scan `waiting` |
| Effects | `effect-applier` claims a row, applies it, and stores the result; `applied` and `failed` rows never reach Jira again |
| Watchdog | Attempt < 3 requeues with a new 12-minute deadline; at attempt 3 the step is `failed`, the run `blocked`, and one Epic comment is enqueued |
| Waves | After wave 1 finishes the lead may spawn a later wave, stop, or pause in `awaiting-review`; caps are 3 waves and 8 steps |
| Memory | The `summarize` step produces one `[Conductor memory]` Epic comment. With the model on it also stores the run's decisions as `memory` rows the next plan recalls; with it off, rows come from `record-decision` |

Effect and step status values, entity attributes, and the compensating kinds are tabulated in
[`docs/reference.md`](docs/reference.md).

## 📁 Repository layout

| Path | Contents |
|---|---|
| `manifest.yml` | All Forge modules: agents, skills, MCP, actions, consumers, triggers, panel, webtrigger, LLM module, entities, scopes |
| `src/actions/` | The seven action handlers, the shared contract, and plan graph validation |
| `src/run/` | State machine, dependency graph, lead loop, approval gates, run budget, critical path, locks |
| `src/store/` | Entity types, store core, Forge adapter, in-memory adapter, generated entity schema |
| `src/effects/` | Effect queue, request keys, applier, Jira payloads, error types |
| `src/worker/` | Step worker, `workerType` handlers, ADF comments, LLM adapter, prompts, guard |
| `src/watchdog/` | Five-minute retry pass, gate, demo hang flag |
| `src/memory/` | Write-back, lessons, scoring, the `[Conductor memory]` comment |
| `src/recorder/` | Event log, journal, replay, fork, re-plan, OTel span fields, timeline |
| `src/blast/` | Blast-radius card and the undo plan. No storage and no Jira |
| `src/chaos/` | In-memory fault schedule. Counters ride on `run.budget` |
| `src/triggers/` | `avi:jira:updated:issue` and `avi:jira:commented:issue` |
| `src/platform/` | Queue push retry shared by the producers |
| `src/skills/`, `skills/` | Skill pack loader, briefs, schema validation, plus the six Markdown packs |
| `src/frontend/`, `src/resolvers/` | UI Kit Run panel and its resolver |
| `src/dev/` | Development-only dispatch webtrigger and a KVS probe |
| `prompts/` | Router and handoff prompts plus the two `rovo:skill` sources |
| `tests/` | `e2e/`, written scenarios, adversarial cases, and the simulation harness with byte budgets |
| `demo/` | Seeded Payments issues, the MCP client demo, and a Cursor config |
| `docs/` | Design, work packages, spikes, milestones, novelty, flight recorder, blast radius, Devpost and video drafts |
| `spikes/` | A separate throwaway Forge app from the week-1 spikes, never merged into the root manifest |

## 🛠️ Development

```sh
npm ci
npm test                    # = node --test
npm run test:simulation     # node --test --test-reporter=spec tests/simulation/*.test.mjs
npm run lint                # forge lint; needs FORGE_EMAIL and FORGE_API_TOKEN
```

- **Simulation harness.** [`tests/simulation/`](tests/simulation) fakes KVS (with read and write byte counters), both queues, Jira REST, Confluence CQL, `@forge/llm`, and the watchdog clock, then drives the real handlers.
- **Byte budgets.** A scenario fails on zero KVS usage or on a cap breach; caps are the measured total plus about 15% in [`tests/simulation/budget.mjs`](tests/simulation/budget.mjs).
- **CI.** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on push and pull request with Node 22.23.4: unit and module tests, then the simulation scenarios, then `forge lint`.
- **Lint needs a token.** The CI lint step exits 0 with a message when `FORGE_API_TOKEN` is not configured, so a green run does not always mean the manifest was linted.
- **Recorded result.** [`docs/milestones.md`](docs/milestones.md) records the M3 exit `npm test` at **384 pass, 1 skipped, 0 fail** on 2026-11-13. That is the repository's own log, not a CI badge.
- **Model off by default.** With `CONDUCTOR_LLM=off` every step comment is built from rules. The research, draft-spec, check-deps, and summary comments end with "Source: built-in rules, no model call." (`sourceLine` in [`src/worker/adf.js`](src/worker/adf.js)), and the two checklists name their skill instead. The stored output records this as `generator: "fallback"`, an internal name, not an error. `npm test` mocks `chat` and `list` and never calls the SDK.

## 🧭 Scope, limits & roadmap

This is a hackathon project, not a product. The boundaries below are the ones the design and the
tests actually enforce.

| Area | Boundary |
|---|---|
| Hosting | Forge app for Jira Cloud; there is no shell and no code sandbox, so the effects queue plus dry-run is the only staging surface |
| Runtime budget | 25 s for a function or resolver, 55 s for an action or webtrigger, 900 s for an async consumer |
| Storage | Custom Entity Store plus KVS. The store rejects a value over 64 KiB. The platform limit is 240 KiB. One event row is one fact |
| Model | `@forge/llm` with family `claude` only, inference capped at 5 minutes; calls are billed to the app developer and there is no free quota |
| External egress | None declared; URL fetches are outside the agent's tool list |
| Agents | Forge has no agent-to-agent call, so workers are queue consumers and are not presented as agents |
| `rovo:mcp` | Preview, one module per app; external clients are disabled until a site admin enables them |
| Live evidence | Several scenarios in [`tests/scenarios/`](tests/scenarios) say "not yet run live"; the repo does not claim otherwise |
| Distribution | Production first deployed 2026-12-03, now 2.8.0 (2026-12-06); sharing is on (Jira). No site has installed it yet, and the installation link is not shared yet; it goes on the Devpost form. No Marketplace publish |

Roadmap, taken from [`docs/milestones.md`](docs/milestones.md) and [`docs/novelty.md`](docs/novelty.md):

- [x] Run the five adversarial tries in [`tests/scenarios/06-adversarial-tries.md`](tests/scenarios/06-adversarial-tries.md) against a live Router (2026-12-04)
- [x] Enable `rovo:mcp` for one external client and confirm `tools/list` (2026-12-04)
- [ ] Finish the live end-to-end pass on the demo site (M4). Happy path passed on 2026-12-03
- [x] `approval` DAG nodes and risk-triggered gates (novelty #5), covered in simulation
- [x] `result.before` on a transition, so undo can restore the status
- [ ] `setFields` and `restoreFields` (not in `EFFECT_KINDS`; see [`docs/freeze.md`](docs/freeze.md))
- [ ] Record the demo video and finish the Devpost copy (M5, M6)

## 🤝 Contributing

The repository is built by three coding agents in parallel, one work package each, so the process
rules are explicit in [`docs/AGENTS-PROTOCOL.md`](docs/AGENTS-PROTOCOL.md) and
[`docs/TASKS.md`](docs/TASKS.md).

1. Work only inside the file ownership of your work package; interface changes update `docs/TASKS.md` in the same PR.
2. Branch as `wp-<id>-<agent>`, one PR per work package, `Closes #<issue>`, rebased on `main`.
3. Before opening a PR, run `npm ci && npm test && npm run lint` and paste the output.
4. Never commit tokens, `.env`, API keys, site credentials, or `forge variables` values.

If the project is useful to you, a ⭐ helps others find it.

## 📄 License & attribution

No `LICENSE` file is included in this repository. [`package.json`](package.json) declares
`"license": "MIT"` and `"private": true`, and [`docs/oss-borrow.md`](docs/oss-borrow.md) recommends
adding the license text before any submission, so treat the declared MIT term as intent rather than
as a shipped license until a `LICENSE` file lands.

Design ideas were drawn from published work — LangGraph, Temporal, DBOS, Inngest, Magentic-One,
OpenTelemetry GenAI semantic conventions, mem0, Graphiti, ExpeL, and others — and are credited per
pattern in [`docs/flight-recorder.md`](docs/flight-recorder.md) and
[`docs/oss-borrow.md`](docs/oss-borrow.md). Both notes state the rule the repository follows: reuse
ideas, not runtimes. `docs/oss-borrow.md` also marks which upstream licenses are safe to borrow from
and which are ideas only.
