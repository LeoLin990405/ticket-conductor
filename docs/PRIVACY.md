# Ticket Conductor privacy policy

Source for the public page at https://gist.github.com/LeoLin990405/abf1489d3fb1ced72c31ab82d8e24173, which the Forge distribution form links as both the privacy policy and the support contact. The public copy drops this paragraph, says "the app's scopes" instead of naming `manifest.yml`, and asks for support as a comment on the gist. It describes what the code in this repository stores. If the code changes, update this file and the gist together.

Last updated: 3 December 2026.

## Who runs the app

Ticket Conductor is a Forge app for Jira Cloud and Rovo. Lin Zhongyue built it for Codegeist 2026. It runs on Atlassian Forge. It has no server of its own and sends no data outside Atlassian.

## What the app reads

- Jira issues in the project of the Epic you ask it to plan. That covers the summary, the description, status, type, links, assignee and reporter.
- Confluence page titles and excerpts from a search. Page bodies are not read.

All reads use the scopes in `manifest.yml`: `read:jira-work`, `write:jira-work`, `storage:app` and `search:confluence`. The app has no delete scope.

## What the app stores, and where

Everything is stored in Forge hosted storage (the Custom Entity Store and the key-value store) inside your Atlassian site's Forge installation.

| Stored | Why | Personal data |
|---|---|---|
| Runs: the Epic key, the goal text, status and budget counters | To run and resume a plan | The goal text is whatever you or the agent wrote |
| Steps: titles, inputs and outputs, including excerpts of related Jira issues | To show the run and to replay it | A research step can store the Atlassian account ID and display name of the most frequent assignee or reporter, as a routing hint |
| Effects: the Jira writes the run made or will make (child issues and comments) | So a retry never writes twice, and undo knows what to reverse | Comment text can include issue excerpts |
| Events: an append-only journal of what happened in a run | Replay and the flight recorder | No user fields |
| Memory: lessons, decisions and playbooks you accept | So the next plan can use them | Free text you approved |

The app stores Atlassian account IDs. It does not store email addresses. Data stays until the app is uninstalled, because Forge hosted storage is removed with the installation. The app does not cache data for a fixed period.

## What the app does not do

- It does not send data to any server outside Atlassian. The manifest has no external fetch permission. One web trigger, `dev-dispatch`, exists for development testing. In production it answers 403 to every request: its secret is not set there, and `CONDUCTOR_APP_ENV=production` refuses it as well.
- It does not use a model outside Atlassian. The Forge LLM module is declared and turned off in production (`CONDUCTOR_LLM=off`).
- It does not sell or share data.
- It does not assign issues to people. The routing hint is shown, never applied.

## Your choices

- Uninstalling the app removes its Forge storage for your site.
- Comments and child issues the app created in Jira stay in Jira like any other content. Delete them in Jira if you want them gone.

## Contact

Leave a comment on the public page (sign in to GitHub to comment). Do not post secrets or personal data in a comment.
