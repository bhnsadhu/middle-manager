---
name: delegate
description: Split a job across subagents, each on the right Claude
argument-hint: <job>
disable-model-invocation: true
---

$ARGUMENTS

Run this as a team. Split it into pieces that don't depend on each other and start one subagent per piece with the Agent tool, in parallel where you can. Leave each subagent's model unset: it is chosen for you. Give each one everything it needs to know, since it can't see this conversation. Keep for yourself the plan, the decisions that affect more than one piece, and checking that the results fit together and work. If the job is too small to split, do it yourself.
