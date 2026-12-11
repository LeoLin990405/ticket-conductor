# Demo seed — Payments project

Source of truth for the issue text: [seed.json](seed.json). If this page and the JSON disagree, follow the JSON. Summaries below match it.

This creates Jira issues only. It does not create a Conductor run, a step, an effect, or a memory. The first live run writes those. `expectedWriteBack` in the JSON is what that run should store. Do not insert it by hand.

Site: `one-atlas-wbha.atlassian.net`, product Jira, environment development. Do not create this data in production.

Do not commit `JIRA_EMAIL`, `JIRA_API_TOKEN`, or any Forge variable value. Set them in the shell for the REST checks, then leave them out of the repo.

## 1. Create the project

In Jira, create a company-managed software project.

| Field | Value |
|---|---|
| Name | Payments |
| Key | PAY |
| Type | Software, company-managed (`projectTypeKey` `software`, style `classic`) |

Company-managed gives you the Epic, Story, Bug, and Task types used in the seed. A team-managed project can still host the demo if it has an Epic type and a parent field. Use `epicRef` in the JSON as "this issue belongs to that Epic" either way.

## 2. Create the issues

Create them in `createOrder`. Put the Epic link (company-managed Epic Link, or team-managed parent) on every issue that has `epicRef`.

| Order | Ref | Type | Summary | Labels | Epic |
|---|---|---|---|---|---|
| 1 | `epic-refunds` | Epic | Ship payment refunds | `conductor-demo`, `refunds`, `payments` | — |
| 2 | `epic-reconcile` | Epic | Reconcile refund ledger | `conductor-demo`, `refunds`, `ledger` | — |
| 3 | `story-refund-api` | Story | Define the refund API | `conductor-demo`, `refunds`, `payments` | Ship payment refunds |
| 4 | `story-ledger-line` | Story | Write the refund ledger line | `conductor-demo`, `refunds`, `ledger` | Ship payment refunds |
| 5 | `bug-duplicate-webhook` | Bug | Duplicate refund webhook creates two ledger lines | `conductor-demo`, `refunds`, `ledger` | Ship payment refunds |
| 6 | `task-capture-dependency` | Task | Confirm dependency on payment capture | `conductor-demo`, `payments` | Ship payment refunds |

Paste each `description` from `seed.json`. Labels are the four in `labels`: `conductor-demo`, `refunds`, `payments`, `ledger`. Every seeded issue carries `conductor-demo`.

On **Reconcile refund ledger**, add a Relates link to **Ship payment refunds** (`issueLinks[0]`, type `Relates`).

Keys are whatever the site assigns. Scenarios talk about refs (`epic-refunds`) and summaries. When you call the agent, pass the real key.

## 3. Check

JQL:

```text
project = PAY AND labels = conductor-demo ORDER BY created ASC
```

Expect 6 issues, 2 of them Epics. The refunds Epic contains the story, the other story, the bug, and the task. The reconcile Epic relates to the refunds Epic.

Optional REST check, after `JIRA_EMAIL` and `JIRA_API_TOKEN` are exported. This reads. It does not print the token.

```bash
curl -sS -u "$JIRA_EMAIL:$JIRA_API_TOKEN" \
  -H "Accept: application/json" \
  --get \
  --data-urlencode "jql=project = PAY AND labels = conductor-demo ORDER BY created ASC" \
  --data-urlencode "fields=summary,issuetype,labels" \
  --data-urlencode "maxResults=20" \
  "https://one-atlas-wbha.atlassian.net/rest/api/3/search/jql"
```

If your site still serves the older search route, the same JQL works at `/rest/api/3/search`.

## 4. What you type in Rovo

On Epic **Ship payment refunds**, start from the primary goal in `demo.primaryGoal`:

> Plan and run this Epic: ship payment refunds that are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.

The reference plan is `demo.planSteps` (6 steps). The agent may title steps differently. A valid plan has 3 to 8 steps, uses `research`, `draft-spec`, and `check-deps`, and covers the API idempotency rule, the capture dependency, the ledger line, and the duplicate webhook. `stepsJson` is `JSON.stringify` of that array. There is no `summarize` step in the plan. The run adds `summarize` when the planned steps are done.

On Epic **Reconcile refund ledger**, after the first run has written memory, use `demo.relatedGoal`:

> Plan how to reconcile the refund ledger with the provider. Keep one refund per payment id.

`recall-memory` should return the `expectedWriteBack` decision (`memType` `decision`, `validUntil` `0`).

## 4a. Live-test issue for the lead spawn path

With `CONDUCTOR_LLM` off, the lead spawns a second wave only when a step summary says "unknown dependency" or "linked bug(s)". No worker writes `followUps` without a model, and the six seed issues contain neither phrase, so a run on the seed stops after wave 1. To test spawn live, one extra issue was created on 2026-12-03:

| Key | Type | Parent | Summary | Labels |
|---|---|---|---|---|
| PAY-21 | Task | PAY-1 | Refund capture has an unknown dependency on the settlement batch | `conductor-demo`, `payments`, `live-test` |
| PAY-46 | Task | PAY-2 | Refund ledger rounding needs a decision from finance | `conductor-demo`, `ledger`, `live-test` |

PAY-46 was added on 2026-12-04 for the lead's ask path: a summary with "needs a decision" pauses the run in `awaiting-review` until someone comments `conductor continue`. It sits under the Reconcile Epic so runs on PAY-1 do not pause.

Runs on 2026-12-04 also left children PAY-38 to PAY-57 (see the docs/milestones.md status log); they go in the same cleanup. Section 7 lists every leftover.

Neither is in [seed.json](seed.json) on purpose: the simulation and e2e fakes read that file, and the extra issues would make every simulated run spawn or pause. Delete PAY-21 and PAY-46 in the 12-13 cleanup, or keep them only if the video needs the spawn or ask shot with the model off.

## 5. Stuck-step recording

For the video's watchdog shot, set the development Forge variable named in `demo.stuckStepVariable`:

```text
CONDUCTOR_DEMO_STUCK_STEP
```

WP4 owns the value format. Any non-empty value should hang one step once. Do not commit the value. Unset it when you are not recording that shot. With the variable unset, scenario 01 expects no hang.

The Watchdog trigger fires every five minutes, but while a run is active it scans only on the :00, :15, :30 and :45 tick (`src/watchdog/gate.js`). A step's `deadlineAt` is 12 minutes after it starts, so the retry comes 12 to about 27 minutes after the step starts. On 2026-12-04 it came 21 minutes after. WP4 can shorten `deadlineAt` while the variable is set. This package does not decide that. The video cuts across the wait. See [scenario 02](../tests/scenarios/02-stuck-step-watchdog.md).

## 6. REST create, if you are not using the UI

Look up issue type ids and the Epic Link field on this site before you post. Field ids differ by site. Company-managed Epic Link is often a custom field. Team-managed uses `parent`.

Create `epic-refunds` and `epic-reconcile` first. Then create each child with the Epic association. Then create the Relates link.

One issue, with description as a single ADF paragraph (replace the type id and the Epic field):

```bash
curl -sS -u "$JIRA_EMAIL:$JIRA_API_TOKEN" \
  -H "Accept: application/json" \
  -H "Content-Type: application/json" \
  -X POST \
  "https://one-atlas-wbha.atlassian.net/rest/api/3/issue" \
  -d @- <<'JSON'
{
  "fields": {
    "project": { "key": "PAY" },
    "summary": "Ship payment refunds",
    "issuetype": { "name": "Epic" },
    "labels": ["conductor-demo", "refunds", "payments"],
    "description": {
      "type": "doc",
      "version": 1,
      "content": [
        {
          "type": "paragraph",
          "content": [
            {
              "type": "text",
              "text": "Paste the epic-refunds description from demo/seed.json."
            }
          ]
        }
      ]
    }
  }
}
JSON
```

Link the two Epics after both keys exist:

```bash
curl -sS -u "$JIRA_EMAIL:$JIRA_API_TOKEN" \
  -H "Accept: application/json" \
  -H "Content-Type: application/json" \
  -X POST \
  "https://one-atlas-wbha.atlassian.net/rest/api/3/issueLink" \
  -d @- <<'JSON'
{
  "type": { "name": "Relates" },
  "inwardIssue": { "key": "PAY-RECONCILE" },
  "outwardIssue": { "key": "PAY-REFUNDS" }
}
JSON
```

Replace `PAY-RECONCILE` and `PAY-REFUNDS` with the keys from the create responses. `epic-reconcile` is the inward issue in that example only so the link exists. Direction for Relates does not change the demo.

Stop when the JQL in section 3 returns the six summaries. Do not seed runs or memories.

## 7. Cleanup list for 12-13

Every live-test leftover on one-atlas-wbha.atlassian.net, from the status log in [docs/milestones.md](../docs/milestones.md). The "Source" column names the status log entry by its bold title. Keep PAY-1 to PAY-6 and the Relates link: they are the seed. Also keep PAY-188, the recording Epic (owner's choice (a) in docs/RECORDING.md decision 1, 2026-12-09): a copy of PAY-1's summary, description and labels with a Relates link to PAY-2. On that day the `refunds` label was removed from PAY-1, so the research lines find PAY-2 to PAY-5 only; add it back to restore the seed. MOBL-52, MSD-3 and MSD-4 belong to the site's own demo data and stay too.

**This list is not a confirmation to delete anything.** Every deletion on the site needs the owner's explicit confirmation, given on the day, naming what is deleted (for example "delete PAY-7 to PAY-13"). Nothing on this page grants that.

**Done on 2026-12-11 (owner's choices on the day).** The TMG project, with TMG-1 to TMG-17 and their comments, was deleted to the Jira trash (`DELETE /rest/api/3/project/TMG?enableUndo=true`); it can be restored until 2027-02-09. Everything else on this page stays: PAY-7 to PAY-187 ("Leave them": the owner's account is a Jira admin but has no Delete or Archive permission in PAY, getting one is a permission change, and none of these issues appears in a shot, since the recording uses PAY-188 and its research finds PAY-2 to PAY-5), MOBL-58 to MOBL-64, MSD-19 to MSD-30, and the comments on PAY-1 (87) and PAY-2 (6). The app's storage for TMG (runs, decision `0ef455a4`, the Proposed lesson) stays too; nothing reads it unless a project with the key TMG exists again. Development smoke runs now use the project TCS ("Conductor smoke", Epic TCS-1), made on 2026-12-11; keep it, it is not demo data and no shot shows it.

### What each action means

| Action | Where it applies | Can it be undone? |
|---|---|---|
| Delete issue | Jira issues | No. Jira Cloud has no recycle bin for issues. This is a permanent delete. |
| Archive issue | Jira issues, on Premium and Enterprise plans | Yes, an admin can restore it. Archived issues leave boards and search. Whether this site offers Archive is unknown: look for it in the issue's ••• menu. |
| Delete project | The TMG project | Jira moves a deleted project to the trash, where it can be restored for 60 days. After that it is permanent. |
| Delete comment | Comments on an Epic | No. Permanent. |
| Cancel or close | Rovo cards and agent sessions | Nothing in Jira changes. A cancelled card writes nothing. |
| None possible | Runs, lessons, memories, playbooks in the app's storage | The app has no delete path. They stay. |

Archive is the reversible choice for issues where the site offers it. Deleting makes the board match this page exactly. Either way the board stops showing the leftovers.

### Jira issues

All of these were created by runs or by hand for live tests. Each needs a permanent delete or, where available, an archive.

| Keys | Run id | Source |
|---|---|---|
| PAY-7 to PAY-13 | `95095bdb-7950-480f-9671-1c30f1c554d6` on PAY-1 | 2026-12-03 (live) |
| PAY-14 to PAY-20 | `2e2edd1d` on PAY-1 | 2026-12-03 (evening), "Second live run" |
| PAY-21 (live-test issue, not a child of a run) | none | 2026-12-04 item, done 2026-12-03; section 4a |
| PAY-22 to PAY-29 | `67d069e4-3c1a-4fef-a0dd-9d7c9ec7fda7` on PAY-1 | 2026-12-04 item, done 2026-12-03 |
| PAY-30 to PAY-37 | `5f37891d-a339-494b-bb5b-69ffd68e0cff` on PAY-1 | 2026-12-04 item, done 2026-12-03 |
| PAY-38 to PAY-45 | `3a84476a-6e66-486a-9c7f-fa193c18f96b` on PAY-1 | 2026-12-05 to 2026-12-10 items, run 2026-12-04 |
| PAY-46 (live-test issue, under PAY-2) | none | 2026-12-05 to 2026-12-10 items, run 2026-12-04; section 4a |
| PAY-47 to PAY-52 | `e6f4381c-2c50-4443-9bad-92433b1c9762` on PAY-2 | 2026-12-05 to 2026-12-10 items, run 2026-12-04 |
| PAY-53 | the fork of `3a84476a` (its own id was not recorded; left in awaiting-review) | 2026-12-05 to 2026-12-10 items, run 2026-12-04 |
| PAY-54 to PAY-56 | `cb54bf7a` on PAY-1 | 2026-12-07 item and owner choices, run 2026-12-04 (afternoon) |
| PAY-57 | `b387145a` on PAY-1 (blocked) | 2026-12-07 item and owner choices, run 2026-12-04 (afternoon) |
| PAY-58 to PAY-61 | `5274767b` on PAY-1 | Model-off output pass, 2026-12-05 |
| PAY-62 and PAY-63 | `5da72441` on PAY-1 | Four parallel in-freeze PRs, merged and checked live, 2026-12-05 |
| PAY-64 to PAY-69 | `5c9ad233` on PAY-2 | Three parallel in-freeze PRs, merged and checked live, 2026-12-06 |
| PAY-70 to PAY-77 | `fb2d88d3` on PAY-1 (PAY-77 is the wave-2 spawn) | Three parallel in-freeze PRs, merged and checked live, 2026-12-06 (evening) |
| PAY-78 to PAY-85 | `8fc9d5d6` on PAY-1 (PAY-84 is the gate, PAY-85 the wave-2 spawn) | Gate line fix, merged and checked live, 2026-12-06 (night) |
| PAY-86 to PAY-95 | `b8ae342f` on PAY-1 (PAY-92 is the gate, PAY-93 the wave-2 spawn) and `96c3add3` on PAY-1 (PAY-94, PAY-95) | Model-off copy fixes, merged and checked live, 2026-12-07 |
| PAY-96 to PAY-101 | `551b647a` on PAY-1 (PAY-96, L3 with the field that does not fail), `f0c1363b` on PAY-1 (PAY-97, L3 that failed, left blocked), `57789367` on PAY-1 (PAY-98 to PAY-100, L1 then L2) and its fork `a17e40b1` (PAY-101) | Live rehearsal, 2026-12-07 |
| PAY-102 to PAY-112 | `2d8cc062` on PAY-1 (PAY-102, L3, left blocked), `f70cb77e` on PAY-1 (PAY-103 to PAY-110, L4 started at once; PAY-105 is the gate, PAY-110 the wave-2 spawn) and `3070f01a` on PAY-1 (PAY-111, PAY-112, risk-review and test-plan) | #148 copy fixes, merged and checked live, 2026-12-07 |
| PAY-113 to PAY-134 | `bc18cbf5` on PAY-1 (PAY-113 to PAY-115, R1), `8fd3bf92` (PAY-116, L3 with a new title, left blocked), `99a0cd96` (PAY-117 to PAY-124, R2; PAY-122 is the gate, PAY-124 the wave-2 spawn), `8e4342da` (PAY-125, fork of R1), `b1ad17c9` (PAY-126, PAY-127, R4 of the playbook shot) and `62cb28d9` (PAY-128 to PAY-134, the starter chip; PAY-131 is the gate, PAY-134 the wave-2 spawn) | Dress rehearsal on 5.46.0, 2026-12-07 |
| PAY-135 to PAY-147 | `a9a69b88` on PAY-1 (PAY-135 to PAY-137, R1), `1596e4c0` (PAY-138 to PAY-145, R2; PAY-142 is the gate, PAY-145 the wave-2 spawn), `0d48379c` (PAY-146, fork of `a9a69b88`) and `bee0518d` (PAY-147, L3 with a new title, left blocked) | #151 to #155, merged and checked live on main b92b452, 2026-12-07 |
| PAY-148 to PAY-150 | `1508d612` on PAY-1 (L1 then L2) | #156 and #157, merged and checked live on 5.48.0, 2026-12-08 |
| PAY-151 to PAY-161 | `44ed2c54` on PAY-1 (PAY-151 to PAY-153, L1) and `512d12c7` (PAY-154 to PAY-161, L4; PAY-160 is the gate, PAY-161 the wave-2 spawn) | #159 to #161, merged and checked live on 5.49.0, 2026-12-08 |
| PAY-162 to PAY-169 | `5b2bc708` on PAY-1 (L4; PAY-168 is the gate) | #163, merged and checked live on 5.50.0, 2026-12-08 |
| PAY-170 to PAY-178 | `265ff59f`, `02abb9ac` and `52cf7743` on PAY-1 (L1, three each) | #164, merged and checked live on 5.51.0, 2026-12-08 |
| PAY-179 to PAY-184 | `841b2397` and `44e6f614` on PAY-1 (L1, three each) | #165, merged and checked live on 5.52.0, 2026-12-08 |
| PAY-185 to PAY-187 | `6038a6f0` on PAY-1 (L1, then L2) | #166 to #172, merged and checked live, 2026-12-08 |
| MOBL-58 to MOBL-64 | `c7253dd0` on MOBL-52 | 2026-12-04 (non-demo Epics) |
| MSD-19 to MSD-24 | `a3652508` on MSD-4 | 2026-12-04 (non-demo Epics) |
| MSD-25 to MSD-30 | `e4a16fd2` on MSD-4 | 2026-12-04 (non-demo Epics) |
| Project TMG with TMG-1 to TMG-17 (deleted to the trash on 2026-12-11) | `6bcdf8c6` (crashed step, retried by the watchdog, finished) and `8ebf0c05` (failed) on TMG-1; TMG-4 to TMG-12 from runs `88735d8c`, `dc9813a3`, `5937444d`, `7b4e2b24`, `845cc376` and `1145aa59` (#176, #177 and #179 checks and the chaos drill, 2026-12-09); TMG-13 to TMG-15 from the smoke runs `a991ae7d`, `92ed3e17` and `0fb3e1eb` (#187 and #188 checks, 2026-12-09) | Owner items done on request, 2026-12-04 (night); 2026-12-09 entry in docs/milestones.md |

PAY-7 to PAY-187 is 181 issues, every key in that range. PAY-21 and PAY-46 change how runs on the seed behave (a spawned wave on PAY-1, a pause for review on PAY-2), and no shot in docs/VIDEO.md needs either. Section 4a still allows keeping them if the owner wants the spawn or ask shot.

The TMG project was created for one test with the owner's approval. Deleting it deletes TMG-1 to TMG-15 with it; archiving the project (Premium and Enterprise) is the reversible choice.

### Comments on the Epics

The child issues take their own step comments with them. The Epics keep theirs. These need a permanent delete per comment, or can stay if they are scrolled past on camera:

- PAY-1: the `[Conductor wave]`, `[Conductor memory]` and `[Conductor plan]` comments from the PAY-1 runs above. Source: every PAY-1 entry above.
- PAY-2: the same kinds from `e6f4381c` and `5c9ad233`, and the two `conductor continue` comments the owner wrote (2026-12-04 at 13:40:59 UTC, and 2026-12-06). Source: the two PAY-2 entries above.
- MOBL-52, MSD-4 and TMG-1: the wave and memory comments from their runs. Source: the same entries as their children.

Do not delete the Epics themselves or edit their descriptions. The seed text is the source the workers read.

### Rovo: unconfirmed cards and Agents-menu sessions

Nothing here is a Jira write, so nothing needs a permanent delete. Cancel or close them so none is confirmed by accident on camera, and record in a new chat.

| What | Where | Source |
|---|---|---|
| Plan split card, never confirmed | PAY-1 | Owner items done on request, 2026-12-04 (night) |
| Plan split card, never confirmed | TMG-1 | Owner items done on request, 2026-12-04 (night) |
| Plan split cards from the adversarial tries, none confirmed: the try 3 card with an invented goal, and the two cards from the Cancel test (the entry does not say whether the try 3 card is one of those two) | PAY-1 | Rules review and adversarial tries, 2026-12-04 (evening) |
| Agents-menu session opened at 18:03, waiting for review | PAY-1 | Rules review and adversarial tries, 2026-12-04 (evening) |
| Agents-menu session opened by mistake at 14:17, waiting for review, nothing confirmed | PAY-1 | Model-off output pass, 2026-12-05 |
| Agents-menu session of the first happy path (its cards were accepted; the run finished) | PAY-1 | 2026-12-03 (live) |

Cards cancelled on 2026-12-06 on PAY-2 (Router goal fix, checked live, and the 12-06 in-freeze entry) wrote nothing and need nothing. Deleting a Rovo chat's history is optional and permanent; it needs the same explicit confirmation as any other delete.

### App storage that cannot be cleaned

The app has no action, resolver or webtrigger body that deletes these. They stay after the Jira cleanup:

- Every run id in the issue table above, plus run `102fc7f4` on PAY-1 (saved, never dispatched; 2026-12-07 item and owner choices), run `20ac6882` on PAY-1 (the starter chip's plan, saved, never dispatched; Live rehearsal, 2026-12-07), runs `8d9bb180`, `9279a42b`, `b275baf4` and `3e84bc77` on PAY-1 (saved, never dispatched; dress rehearsal, 2026-12-07), run `6f7c9436` on PAY-1 (saved, never dispatched; the #155 watchdog check), runs `52a73630` and `3fe6c9f2` on PAY-1 (saved, never dispatched; #166 to #172, 2026-12-08; `52a73630` also left one `[Conductor plan]` comment on PAY-1) and the forked run of `3a84476a`. "Runs on this Epic" on PAY-1 and PAY-2 keeps listing them (up to 20), so neither Epic shows the empty panel again. See the open decisions in [docs/RECORDING.md](../docs/RECORDING.md).
- Lesson `60812948` (accepted, then rejected), a proposed lesson from the 2026-12-04 watchdog retry, and the proposed lesson from run `f0c1363b` (the JQL syntax error, Live rehearsal, 2026-12-07; updated by run `2d8cc062` on 5.46.0). None of them changes a plan while it is not accepted. Also lesson `45848b91` (accepted, then rejected, dress rehearsal) and lesson `9e7fac3a`, "Search refunds with a garbled query" (run `bee0518d`; accepted for the shot 13 rehearsal on 2026-12-08, then rejected). The 13 "watchdog retry on stuck step" lessons that saved-only plans left before #155 were all rejected on 2026-12-08 (owner's decision); one of them has one upvote from the #171 check. On PAY the only Proposed lesson left is "Search refunds with a broken query" (run `f0c1363b`). Since #156 plan-split reuses accepted lessons only, so none of these reaches a plan.
- Decision `e24ad039` on PAY (recorded on PAY-1 on 2026-12-08 UTC with the `expectedWriteBack` text, after #157 was deployed). `recall-memory` returns it, plan-split adds it to the draft-spec step as a constraint, and that step's comment shows it under "Context". It replaces decision `c2748d4e` (recorded in the Rovo UI pass, 2026-12-04), which fell out of the 50 newest memory rows on PAY. **Since development 5.56.0 (2026-12-08) both are recalled:** #171 moved old lesson versions out of those rows and `c2748d4e` came back into reach, so a PAY plan quotes two decisions and adds both to the draft-spec step (run `3fe6c9f2`). The app cannot retire a memory. On 2026-12-08 the owner chose to keep both, so the recording shows two decisions (docs/RECORDING.md shots 2 and 13). Do not record the decision a third time.
- Decision `0ef455a4` on TMG ("An invoice CSV export only lists accounts the requesting user can see.", recorded 2026-12-09 for the #175 check; the second, identical request saved nothing). Runs `88735d8c` and `dc9813a3` on TMG-1 (#176 and #177 checks), `5937444d` (the #179 smoke run), and the three chaos drill runs `7b4e2b24` (no fault armed), `845cc376` and `1145aa59` (2026-12-09); their `run.budget.chaos` keeps the `fired` list. Runs `a991ae7d` (stays Blocked with its only step Done: retried before #188), `92ed3e17` (done) and `0fb3e1eb` (blocked on purpose by a broken query; it left one Proposed lesson on TMG, not accepted). Run `1145aa59` was then undone (procedure B check): TMG-12 is Done with the label `conductor-rolled-back`, and the run's comments were deleted.
- The playbook `refund-checks` saved on PAY by run `b1ad17c9` (dress rehearsal). A plan reuses it only when the request names it.
- The playbook `refund-shipping` saved on PAY. A plan reuses it only when the request names it, or when the goal matches its saved goal exactly.

### Not on this site

The development installs on zhongyuelin990405.atlassian.net stay by the owner's 2026-12-03 decision (2026-12-03 (night) entry). The MCP tools switch for development stays on; both OAuth grants were already removed (Owner items done on request, 2026-12-04 (night)).
