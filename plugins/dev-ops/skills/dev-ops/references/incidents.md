# Incidents: response, on-call, runbooks, postmortems

## During an outage
1. **Declare it** as soon as users are hurt or may be: name an incident lead, open one channel, write the start time. One lead decides; others work the tasks the lead hands out. [R-incident-1] [R-incident-7]
2. **Mitigate before you diagnose.** Restore service first: roll back the last deploy, turn off the flag, fail over, shed load, scale. Each of these on production is the owner's yes (or the on-call's standing authority the owner gave in writing); propose the step with its risk in one line, and wait for that yes. [R-incident-2]
3. **Read, don't change.** Gather evidence read-only: dashboards, logs, traces, `kubectl get/describe/logs`, the deploy history, recent config changes. Keep a timeline with UTC times as you go. [R-incident-1] [R-incident-2]
4. **Communicate** on a fixed beat (for example every 30 minutes, or on change): what users see, what is being done, when the next update comes. Text for a status page or customers is shown to the owner before it goes out. [R-incident-1]
5. **Close** when the SLI is back within the SLO and stays there; note the end time and the budget spent. [R-sre-1] [R-sre-4]

## On-call
- A rota with a primary and a secondary, handover notes, and pages limited to real, actionable symptoms (references/sre.md). Track pages per shift; too many is a reliability bug to fix, not a person to push harder. [R-incident-3] [R-obs-4]
- Every page links a runbook. [R-incident-3]

## Runbook (one per alert)
```markdown
# <alert name>
**What it means:** the user symptom, and the SLO it burns.
**First look:** the dashboard link and the 2-3 queries that tell you where.
**Mitigate:** ordered steps, each with the exact command, what it changes, and whether it needs the owner's yes.
**Escalate:** who, and when (after how long or what sign).
**Verify:** how you know it is fixed.
```

## Postmortem ("เว็บล่มเมื่อคืน เขียน postmortem")
Blameless: it asks what in the system let a reasonable person's action cause harm, never who to blame; names are roles. Write it within a few days, from the timeline, logs and chat, not memory. [R-incident-4]

```markdown
# <date>: <what users saw, in one line>
## Summary
Three sentences: what broke, the impact, the fix.
## Impact
Who was hit and how: duration (UTC start and end), share of requests or users, error budget spent, data lost, SLA breached or not.
## Timeline (UTC)
One line per event: detection, each key decision, mitigation, recovery, and how each was learned.
## Root cause and trigger
The trigger (what set it off) and the causes (why the system let it hurt users), proven with the evidence: the log line, the graph, the commit.
## Detection
How we found out (alert, customer, luck) and how long it took; what would have found it sooner.
## What went well, what went badly, where we got lucky
## Action items
| Action | Kind (prevent, detect, mitigate) | Owner | Ticket | Due |
```
- Action items are specific and owned; "be more careful" is not one. Each guard added (a test, an alert, a check, a limit) is linked. [R-incident-5] [R-incident-4]
- Where the project uses onscope, its incident format in onscope's `docs/postmortem.md` (with "Why every check missed it") is the same idea for a bug; use that one when the incident is a code defect that escaped review. [R-incident-4]
- The write-up stays in the project's own repo or notes; sharing it outside the team is the owner's call. [R-incident-5]
- A security incident (a breach, leaked data, an attacker in the system) also follows NIST SP 800-61 Rev. 3. [R-incident-6]

Sources: each practice's tag points to its dated source in [research.md](research.md).
