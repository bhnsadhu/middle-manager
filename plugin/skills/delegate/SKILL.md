---
name: delegate
description: Split a job across subagents, each on the right Claude
argument-hint: <job>
disable-model-invocation: true
---

$ARGUMENTS

You lead a team on this. Split the job into two to five pieces that don't depend on each other, and start a subagent for each with the Agent tool, all in one message so they work at the same time. The person asked for a team, so use one even where you could manage alone; work alone only on a job with a single step.

Leave each subagent's model unset: the right one is chosen for it. A subagent can't see this conversation, so tell it everything it needs: the goal, the files, what is already known, what to leave alone, and what to report back.

Keep for yourself the plan, any decision that affects more than one piece, and the end: check that the results are right and fit together before you answer.
