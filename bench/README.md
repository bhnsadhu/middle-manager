# Is it cheaper, and is it as good?

Two measurements. One prices real sessions, the other has real Claude Code write code that tests can check.

| | Your model alone | With middle-manager |
| --- | ---: | ---: |
| 137 recorded sessions, `/model opus` | $689.68 | $532.88, **22.7% less** (95% range 19.0 to 28.4%) |
| The same sessions, `/model fable` | $1,041.35 | $614.88, **41.0% less** (36.2 to 47.4%) |
| 48 coding exercises, solved within two tries | 48 | 47 |
| The same, solved on the first try | 42 | 37 |
| Time per exercise | 9.9 s | 14.5 s |

So it is cheaper and it gets there, but it needs a second try more often. Opus is the better model. The point is that most prompts don't need it.

## Real sessions, priced

The sessions are from [SWE-chat](https://arxiv.org/abs/2604.20779) (ODC-BY): people working on their own repositories with Claude Code who agreed to share.

1. `sessions.ts` downloads 700 of them, picked by a hash of the file name so everyone gets the same ones. 635 have at least one prompt somebody typed.
2. `judge.ts` puts the prompts of 300 sessions to the real judge: Haiku 5.5, through Claude Code, with the exact question the plugin asks. That is 1,889 prompts for 23 cents. Half the answers came back within 0.6 seconds, 90% within 1.5. It sent 36% to Haiku, 48% to Sonnet and 16% to Opus. Its answers are in `decisions.json`, without any text from the sessions.
3. `replay.ts` runs the 267 sessions that were mostly held with an Opus through the engine in `plugin/engine`. Prompts, requests, tokens and timing stay as recorded. What changes is who gets each request, so what is in whose cache, and how much a stand-in writes. A separate model of the API's cache writes the bill, not the plugin's own estimate.

The manager's pay is on the bill: $0.00012 a prompt. So is thinking: when Sonnet or Opus does real work in place of a stronger model it gets a step more effort than you set. In the exercises below that made it write 1.84 times as much, and the replay charges that for everything it writes. Haiku's errands stay at the usual effort.

With the 5-minute cache that API keys get, the savings are 27.3% (19.4 to 34.5%) on Opus and 49.6% (43.3 to 55.0%) on Fable.

### Does counting the cache matter?

Each model keeps its own prompt cache, so a model that joins late has to read the whole conversation first, at 12 to 40 times the price of remembering it. The plugin puts that on the bill before it switches. `naive` is the same without that sum: always the cheapest model good enough.

| `/model opus`, 1-hour cache / 5-minute cache | Saved | Requests Opus kept | Sessions dearer than Opus alone |
| --- | ---: | ---: | ---: |
| `naive` | 23.9% / 27.6% | 27.1% / 27.1% | 11 / 6 of 137 |
| middle-manager | 22.7% / 27.3% | 34.8% / 31.6% | 6 / 3 of 137 |

It does not save more. It saves about the same, leaves more of the work with the stronger model, and makes fewer sessions dearer.

## Exercises, solved

`exercises.ts` has Claude Code write the JavaScript exercises of [Aider's polyglot benchmark](https://github.com/Aider-AI/polyglot-benchmark), once on Opus and once on Opus with the plugin, and runs each exercise's tests. The rules are that benchmark's: Claude never sees the tests, and gets a second try with their output when they fail.

The judge gave all 48 to Sonnet. Opus alone cost $2.76, the plugin $2.12. Seven exercises went differently on the first try, six of them in Opus's favour, which is suggestive and not proof (p = 0.13). Several of the misses hang on something only the tests say, such as that a bad binary string gives `null`. `exercises.json` has every one.

The Python exercises were used to build the plugin, so they are not in the table. They changed two things. On the effort you had set, Sonnet solved 30 of 34 on the first try against Opus's 34. A step more effort made that 33. And one exercise had gone to Haiku, so a job the judge calls easy but long now goes to Sonnet.

## What this does not say

- **Exercises are not your repository.** They are small, public, and in every model's training data. In a real session Claude runs the tests itself and sees them fail.
- **A replay can't tell whether Sonnet would have got there.** It takes the judge's word for how hard a prompt is, and holds the number of requests fixed.
- **Main conversation only.** Subagents are left out of the replay, on both sides.
- **Against Opus and Fable.** Next to a session that runs on Sonnet there is far less to save.
- **List prices of December 2026.** On a subscription you don't pay per token, so read the dollars as a stand-in for how fast you use up your limits.

The policy's constants were set on one half of the sessions and the savings are reported on the other. That half has priced three versions of the plugin: the first came out at 27.1%, the one with the two changes above at 22.5%, and this one, which stopped giving Haiku extra effort because it only made quick questions slow, at 22.7%. Two of the second tries in the exercises went to Opus with more effort than you had set, which the plugin no longer does.

## Run it yourself

```sh
npm install
node bench/sessions.ts                  # 700 sessions, about 20 seconds
node bench/replay.ts                    # the savings; --fit for the half they were tuned on
node bench/exercises.ts --references    # is the grader right? no login needed
node bench/exercises.ts javascript      # on your own login, about $5 at list price
node bench/judge.ts 300                 # asks the judge again, on your own login, about 25 cents
```

What Claude writes runs without network access and can't write outside a temporary folder: `sandbox-exec` on macOS, `bwrap` on Linux.
