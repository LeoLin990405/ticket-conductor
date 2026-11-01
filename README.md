# Ticket Conductor

**Ticket Conductor** is a Forge app for Jira that turns one Rovo conversation into a supervised, parallel run. Mention the Conductor on an Epic and a restricted *Router* agent plans the work, splits it into child issues (the *Tickets*), dispatches each to an asynchronous *Worker*, watches progress with a *Watchdog* that retries stuck steps, applies every Jira side effect through an idempotent effects queue, and finally writes a summary and the decisions it made back to the Epic, so the next run on a related Epic can recall them. Jira is the ledger; Rovo is the PM; Forge runs everything.

- Hackathon: [Codegeist 2026](https://codegeist2026.devpost.com/) — category *Apps for Software Teams*, bonus *Best Agents*
- Deadline: **2026-12-22 12:00 PT** (2026-12-23 04:00 Beijing)
- Design: [docs/DESIGN.md](docs/DESIGN.md) · Work packages: [docs/TASKS.md](docs/TASKS.md) · Agent rules: [docs/AGENTS-PROTOCOL.md](docs/AGENTS-PROTOCOL.md)

## Setup

Requirements: Node **22.23.x**, Forge CLI **14.2.0** (`npm i -g @forge/cli@14.2.0`).

```bash
export FORGE_EMAIL=you@example.com
export FORGE_API_TOKEN=...        # https://id.atlassian.com/manage-profile/security/api-tokens — never commit
npm ci
npm run lint                      # = forge lint
```

## Deploy / install (development environment only)

```bash
forge deploy -e development
forge install -e development --site zhongyuelin990405.atlassian.net --product jira   # first time only
forge install --upgrade -e development --site zhongyuelin990405.atlassian.net --product jira  # after scope changes
forge tunnel                      # local iteration
```

Production deploys are done only by the coordinator.

## Repo layout

```
manifest.yml          Forge modules (owned by WP9 integration)
src/index.js, src/triggers/   handler exports + Jira event trigger (WP9)
src/store/            data model + storage layer (WP1)
src/effects/          idempotent effects queue (WP2)
src/worker/           async step workers + run state machine (WP3)
src/watchdog/         scheduled retry of stuck steps (WP4)
src/actions/          Rovo action handlers (WP5)
src/memory/           run memory write-back + recall (WP6)
prompts/              Router / skill prompts (WP7)
src/frontend/         UI Kit issue panel (WP8)
demo/, tests/scenarios/, docs/VIDEO.md   demo data, scenarios, video script (WP7)
spikes/, docs/spikes/ week-1 capability spikes (WP0)
```

## Development-only dispatch webtrigger

`dev-dispatch` (src/dev/devDispatch.js) lets you plan/dispatch a run without Rovo chat.
It answers 403 unless the request carries `x-dev-secret` equal to the
`DEV_WEBTRIGGER_SECRET` variable, which is set **only** in the development
environment (`forge variables set -e development --encrypt DEV_WEBTRIGGER_SECRET …`).
Never set that variable in staging/production. Get the URL with
`forge webtrigger create -e development -s <site> -p jira -f dev-dispatch`.
Body: `{"runId": "..."}`, `{"plan": {epicKey, goal, stepsJson}}`, or add `"statusOnly": true`.
