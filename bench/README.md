# Is it cheaper, and is it as good?

Three measurements: recorded sessions priced again, conversations held twice on real models, and code that tests can check.

| | Your model alone | With middle-manager |
| --- | ---: | ---: |
| 137 recorded sessions, `/model fable` | $1,041.35 | $691.73, **34% less** (95% range 27 to 42%) |
| The same sessions, `/model opus` | $689.68 | $570.85, **17% less** (12 to 24%) |
| 8 live conversations, `/model opus` | $1.88 | $1.56, **17% less** |
| Time per answer in those | 8.6 s | 9.5 s |
| 48 coding exercises, solved on the first try | 42 | 37 |
| The same, solved within two tries | 48 | 47 |

So it is cheaper and it gets there, but it needs a second try more often. Opus is the better model. Most prompts don't need it.

The first two rows also say this: with Fable on call, the sessions cost about what Opus alone did.

## Recorded sessions, priced

The sessions are from [SWE-chat](https://arxiv.org/abs/2604.20779) (ODC-BY): people working on their own repositories with Claude Code who agreed to share.

1. `sessions.ts` downloads 700 of them, picked by a hash of the file name so everyone gets the same ones. 635 have at least one prompt somebody typed.
2. `judge.ts` puts the prompts of 300 sessions to the real judge: Haiku 5.5, through Claude Code, with the exact question the plugin asks. That is 1,889 prompts for 26 cents. Half the answers came back within 0.52 seconds, 90% within 0.63. It sent 35% to Haiku, 44% to Sonnet, 21% to Opus and five prompts to Fable. Its grades are in `decisions.json`, without any text from the sessions.
3. `replay.ts` runs the 267 sessions that were mostly held with an Opus through the engine in `plugin/engine`. Prompts, requests, tokens and timing stay as recorded. What changes is who gets each request, so what is in whose cache, and how much is written. A separate model of the API's cache works out the bill, not the plugin's own estimate.

Two things are charged that are easy to leave out. The manager's own pay is $0.00014 a prompt. And cheaper Claudes write more for the same job, mostly thinking: 1.73 times as much as Opus over the 91 answers below where both did the same one. The replay charges that on everything they write, and keeps it in their own prompt from then on, where it is read again with every request.

With the 5-minute cache that API keys get, the savings are 42% on Fable (35 to 49%) and 21% on Opus (13 to 29%).

### Does counting the cache matter?

Each model keeps its own prompt cache, so a model that joins late has to read the whole conversation first, at 12 to 80 times the price of remembering it. The plugin puts that on the bill before it switches. `naive` is the same without that sum: always the cheapest model good enough.

| `/model opus`, 1-hour cache / 5-minute cache | Saved | Requests Opus kept | Sessions dearer than Opus alone |
| --- | ---: | ---: | ---: |
| `naive` | 17.6% / 21.1% | 30.3% / 30.3% | 20 / 12 of 137 |
| middle-manager | 17.2% / 21.1% | 37.8% / 34.1% | 11 / 6 of 137 |

It does not save more. It saves the same, leaves more of the work with the stronger model, and makes fewer sessions dearer.

### It can start with a loss

What a newcomer has to read is paid at once and earned back over the prompts that follow. In between, `/payroll` shows a loss. This is how often it would have shown one of a cent or more:

| 1-hour cache / 5-minute cache | Times behind | In how many of the 137 | Level again before the end | Within two prompts |
| --- | ---: | ---: | ---: | ---: |
| `/model opus` | 36 / 22 | 27 / 20 | 23 / 14 | 13 / 11 |
| `/model fable` | 4 / 1 | 3 / 1 | 4 / 1 | 4 / 1 |

### A plan is two jobs

Once you approve a plan, Claude Code goes on in the same turn, so whoever wrote it would also build all of it. The plugin has someone senior write it, then sizes the approved plan up as a new job. Twelve of the 137 sessions have approved plans, 24 in all. This is what those twelve cost:

| 1-hour cache / 5-minute cache | Your model alone | If whoever plans also builds | Handed over |
| --- | ---: | ---: | ---: |
| `/model fable` | $156.79 / $221.59 | $136.04 / $168.89 | $118.37 / $155.60 |
| `/model opus` | $109.65 / $141.14 | $102.96 / $140.34 | $96.80 / $136.75 |

The judge was never asked about these 24. The replay takes each for a medium job for Sonnet, because Sonnet is who the judge gave 45 of the 49 plans it did read, the ones that open a conversation with "Implement the following plan". Whether Sonnet then gets it still depends on the sums: when reading the conversation first would cost more than it saves, the planner builds after all.

Take this as a direction, not a rate. In the other half of the sessions, with only seven approved plans, handing over was worth 7% on Fable and 1% on Opus, and cost 1% more on Opus with the 5-minute cache.

### Compacting is dear

When a conversation gets compacted, Claude Code has the session's own model write the summary, whoever did the work. If that was somebody else, your model reads everything for the first time, only to sum it up. These sessions were compacted 24 times.

| What the 24 cost, 1-hour cache / 5-minute cache | Your model alone | With middle-manager |
| --- | ---: | ---: |
| `/model fable` | $3.66 / $10.17 | $68.51 / $43.91 |
| `/model opus` | $2.22 / $5.41 | $20.81 / $16.13 |

All of it is in the totals above. On Fable it is a tenth of what is left to pay.

## Conversations, held twice

`live.ts` types the same eight conversations into real Claude Code twice, once on Opus and once on Opus with the plugin. They are 51 prompts about `jobs/`, a small job queue with a few bugs in it: what does this do, add that, why does this run twice, one line for the changelog. Claude can read files but not change them, so both sides start every prompt from the same code.

| Conversation | Prompts | Opus alone | Managed | |
| --- | ---: | ---: | ---: | --- |
| `cli` | 7 | $0.20 | $0.12 | 42% less |
| `crash` | 7 | $0.35 | $0.23 | 34% less |
| `retries` | 7 | $0.22 | $0.16 | 28% less |
| `clear` | 7 | $0.23 | $0.21 | 9% less |
| `size` | 4 | $0.15 | $0.14 | 8% less |
| `schedule` | 7 | $0.26 | $0.25 | 5% less |
| `types` | 7 | $0.29 | $0.28 | 5% less |
| `changelog` | 5 | $0.19 | $0.19 | 1% more |

Haiku gave 23 of the answers, Sonnet 20 and Opus 8. Whoever joins has to read the conversation once, so **a short one that needs three different Claudes saves next to nothing**.

One run is one run: with two earlier versions of the judge the same conversations came out 18% and 38% cheaper.

This is also the check on the receipt. `/payroll` can only estimate what Opus alone would have cost. It said $1.96 for all eight, and Opus alone did cost $1.88. For a single conversation it was off by up to 24%, in either direction.

## Exercises, solved

`exercises.ts` has Claude Code write the JavaScript exercises of [Aider's polyglot benchmark](https://github.com/Aider-AI/polyglot-benchmark), once on Opus and once on Opus with the plugin, and runs each exercise's tests. The rules are that benchmark's: Claude never sees the tests, and gets a second try with their output when they fail.

Opus alone cost $2.76 and took 9.9 seconds an exercise. The plugin cost $2.12 and took 14.5. Seven exercises went differently on the first try, six of them in Opus's favour, which is suggestive and not proof (p = 0.13). Several of the misses hang on something only the tests say, such as that a bad binary string gives `null`. `exercises.json` has every one.

These were run with the judge before this one. It gave all 48 to Sonnet; the current one gives three of them to Opus, and nothing else about how an exercise is done has changed since, except that a second try no longer gets more effort from Opus than you had set.

The Python exercises were used to build the plugin, so they are not in the table. They changed two things. On the effort you had set, Sonnet solved 30 of 34 on the first try against Opus's 34. A step more effort made that 33, so that is what a stand-in gets now. And one exercise had gone to Haiku, so a job the judge calls easy but long now goes to Sonnet.

## What this does not say

- **Exercises are not your repository.** They are small, public, and in every model's training data. In a real session Claude runs the tests itself and sees them fail.
- **A replay can't tell whether Sonnet would have got there.** It takes the judge's word for how hard a prompt is, and holds the number of requests fixed. The Fable rows assume Fable would have needed the same requests as the Opus that was recorded.
- **Main conversation only.** Subagents are left out of the replay, on both sides.
- **Claude Code's own errands are missing.** It guesses your next prompt and writes recaps, on your own model and only after that has answered. The recordings don't show those requests, so neither side pays for them. `/btw` and `/recap` typed by hand go to your own model too, which may have to read everything first.
- **Against Opus and Fable.** Next to a session that runs on Sonnet there is far less to save.
- **List prices of December 2026.** On a subscription you don't pay per token, so read the dollars as a stand-in for how fast you use up your limits.

The policy's constants and the judge's wording were settled on one half of the sessions, and the savings are reported on the other. That other half has been priced several times as the plugin changed. The first version came out at 27% on Opus. It is 17% now because the replay got stricter about what cheaper Claudes write, and because the judge now sends more to Opus.

## Run it yourself

```sh
npm install
node bench/sessions.ts                  # 700 sessions, about 20 seconds
node bench/replay.ts                    # the savings; --fit for the half things were settled on
node bench/live.ts --summary            # the live conversations, as last measured
node bench/exercises.ts --references    # is the grader right?
```

Those need no login. These run on yours, and all three in a row can use up a subscription's five-hour limit:

```sh
node bench/judge.ts 300                 # asks the judge again, about 26 cents at list price
node bench/live.ts                      # holds the conversations again, about $3.50
node bench/exercises.ts javascript      # solves the exercises again, about $5
```

What Claude writes runs without network access and can't write outside a temporary folder: `sandbox-exec` on macOS, `bwrap` on Linux.
