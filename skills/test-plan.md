---
name: test-plan
description: Test cases a tester can run, taken from the Epic's own rules.
tools: []
procedure: checklist
doneWhen: The summary lists how many cases were written, and each case is a checklist line.
budget:
  maxToolCalls: 2
  maxOutputBytes: 2048
outputSchema: {"type":"object","required":["summary"],"properties":{"summary":{"type":"string","maxLength":2000},"notes":{"type":"array"},"confidence":{"type":"number","minimum":0,"maximum":1}}}
---

<!-- skill-body -->
# Test-plan skill body

No model call. The rule sentences of the Epic that match this step become cases first, each with one short instruction for its kind of rule, then each checklist line becomes one case. The list opens with a rule a tester can push against: a limit, an access check, or an error. It never opens with the rule the risk review opens with; when the Epic has only that one rule, the main flow case comes first. A checklist line is skipped when an Epic case already covers the same concern. Allowed tools: none. Do not call a tool or change Jira. Add a case by editing this file.

## Checklist
- The main flow works end to end with valid input
- Invalid or missing input is rejected with a clear error
- Sending the same request twice gives the same result
