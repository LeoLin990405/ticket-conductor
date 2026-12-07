---
name: risk-review
description: Delivery risks for this step, taken from the Epic's own rules.
tools: []
procedure: checklist
doneWhen: The summary states how many risks were listed, or that the checklist was empty.
budget:
  maxToolCalls: 2
  maxOutputBytes: 2048
outputSchema: {"type":"object","required":["summary"],"properties":{"summary":{"type":"string","maxLength":2000},"notes":{"type":"array"},"confidence":{"type":"number","minimum":0,"maximum":1}}}
---

<!-- skill-body -->
# Risk-review skill body

No model call. The rule sentences of the Epic that match this step come first, then this checklist. The list opens with the Epic rule that fails quietly when it is missed: a second write, then half-stored data. A checklist line is skipped when an Epic line already covers the same concern. Allowed tools: none. Do not request a Jira change. The stored result is one short summary. The child issue keeps every line.

## Checklist
- A retry or a duplicate delivery must not write the same change twice
- A failure halfway through must not leave half-written data
- Existing behaviour outside this Epic must keep working (regression)
