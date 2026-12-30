# What it saves

Recorded Claude Code sessions, replayed through the plugin's own engine and priced at list prices.

| 137 sessions the policy was not tuned on | Opus 5.6 alone | With middle-manager | Saved | 95% range |
| --- | ---: | ---: | ---: | ---: |
| 1-hour prompt cache (Claude subscriptions) | $689.68 | $502.78 | **27.1%** | 21.4 to 35.0% |
| 5-minute prompt cache (API keys) | $787.84 | $545.97 | **30.7%** | 22.7 to 40.1% |

The manager's own pay is in there: one small Haiku request per prompt, $0.00011 each.

Of 11,179 requests on the 1-hour cache, Haiku took 24.5%, Sonnet 41.9% and Opus 33.7%. Three sessions of the 137 came out more than 1% dearer than Opus alone.

## Does counting the cache matter?

Each model keeps its own prompt cache, so a model that joins late has to read the whole conversation first, at 12 to 40 times the price of remembering it. The plugin puts that on the bill before it switches. `naive` is the same grades without that sum: always the cheapest model good enough.

| 1-hour cache / 5-minute cache | Saved | Requests Opus kept | Sessions dearer than Opus alone |
| --- | ---: | ---: | ---: |
| `naive` | 27.5% / 30.9% | 29.9% / 29.9% | 5 / 5 of 137 |
| middle-manager | 27.1% / 30.7% | 33.7% / 32.2% | 3 / 5 of 137 |

So it does not save more. It saves the same while leaving more of the work with the stronger model, because some of those switches bought nothing.

## How it was done

1. `sessions.ts` downloads 700 sessions of [SWE-chat](https://arxiv.org/abs/2604.20779): people working on their own repositories who agreed to share (ODC-BY). 635 have at least one prompt somebody typed. The sample is picked by a hash of the file name, so everyone gets the same one.
2. `judge.ts` puts the prompts of 300 of them to the real judge: Haiku 5.5, through Claude Code, with the exact question the plugin asks. That is 1,889 prompts for about 21 cents. Half the answers came back within 0.4 seconds, 90% within 1.4. It graded 43% as anyone's work, 40% as an engineer's and 16% as a senior's. Its answers are in `decisions.json`, without any text from the sessions.
3. `replay.ts` runs the 267 sessions that were mostly held with an Opus through the engine in `plugin/engine`. What was recorded stays fixed: prompts, requests, tokens, timing. What changes is who gets each request, and so what is in whose cache. A separate model of the API's cache writes the bill, not the plugin's own estimate.

The sessions were split in two before anything was tuned. The sizes in `TYPICAL` and the share in `promptsToShareItWith` were set on one half (130 sessions, 26.0% and 32.0% saved). The table above is the other half, run once.

```sh
node bench/sessions.ts        # 700 sessions, about 20 seconds
node bench/replay.ts          # the tables above; --fit for the other half
node bench/judge.ts 300       # optional: ask the judge again, on your own login
```

## What it does not say

- **Nothing about quality.** A replay can't tell whether Sonnet would have got there. It takes the judge's word for how hard a prompt is.
- **Tokens are held fixed.** A smaller model may need more requests for the same job, or fewer.
- **Main conversation only.** Subagents are left out, on both sides.
- **Against Opus.** Next to a session that runs on Sonnet there is far less to save. Sonnet for everything would be half of Opus's price exactly; the point is not to hand it the 16%.
- **List prices of December 2026.** On a subscription you don't pay per token, so read the dollars as a stand-in for how fast you use up your limits.
