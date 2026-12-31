<p align="center">
  <img src="plugin/.claude-plugin/icon.png" width="120" alt="A necktie with four stripes, one colour for each Claude">
</p>

<h1 align="center">middle-manager</h1>

<p align="center"><b>Does no work. Decides which Claude does.</b></p>

<p align="center">
  <a href="https://middle-manager.bhanusadhu.com"><b>See it decide → middle-manager.bhanusadhu.com</b></a><br>
  A Claude Code plugin. No API key, no proxy, no account.
</p>

```sh
claude plugin install middle-manager --marketplace bhnsadhu/middle-manager
```

<sub>Claude Code 2.1.333 or newer. If it says `unknown option '--marketplace'`, yours is older: run `claude update` first. Already in a session, or in VS Code? Type the same line there, with `/plugin` instead of `claude plugin`.</sub>

![Claude Code in a terminal. A question goes to Haiku, a new feature to Sonnet, a daylight saving bug to Opus and "shorter" back to Haiku, and the line above the prompt says who and why each time. It ends with the /payroll receipt.](docs/demo.gif)

<sub>A session recorded on the real models, played back faster. Watch the line above the prompt.</sub>

Every prompt goes to the cheapest Claude that can do it. Haiku looks things up, Sonnet builds, Opus gets the bug nobody understands, and Fable is on call. You keep typing in the same Claude Code.

| 137 recorded sessions, priced | Your model alone | With middle-manager |
| --- | ---: | ---: |
| `/model fable` | $1,041 | **$692**, 34% less |
| `/model opus` | $690 | **$571**, 17% less |

So **Fable on call costs about what Opus alone does**. The catch: on coding exercises it got 37 of 48 right on the first try where Opus got 42. By the second try it was 47 to 48. [How this was measured](bench/README.md)

## The problem

You pick a model with `/model` and everything goes to it. On Opus, Opus does "commit this". On Sonnet, Sonnet gets the race condition. With the built-in `opusplan`, Opus plans and Sonnet does everything else, the commit and the race condition alike.

Switching by hand means thinking about models instead of your code. It can also cost more than it saves, because every Claude keeps its own prompt cache: whoever you switch to has to read the whole conversation first.

**The goal: the right Claude on every prompt, without you thinking about it, for less than your own model costs alone.**

## How it works

1. **You type.** Same prompt box, same session, same tools.
2. **Haiku sizes it up.** In half a second it says what the work comes down to, how strong a worker it needs, and how long it will take.
3. **The manager does the sums.** For every Claude good enough, up to your own `/model`: the price of the job plus the price of reading the conversation it hasn't seen. The cheapest one gets it.
4. **They get to work.** Claude Code runs as always, with that model and an effort to match.
5. **A plan is two jobs.** Somebody senior writes it. Once you approve it, building it is sized up as a new job, which often goes to Sonnet.
6. **Somebody senior steps in.** Three failed tool calls in a row, and the next Claude up takes over in the middle of the job.

| | Title | Gets |
| --- | --- | --- |
| **Haiku** | Intern | Questions, lookups, renames, commits, "shorter" |
| **Sonnet** | Engineer | Features you described, tests, docs, bugs with a known cause |
| **Opus** | Staff engineer | Bugs nobody understands, design, concurrency, security |
| **Fable** | Principal, on call | Whole systems from nothing, research-grade problems |

Subagents are staffed the same way, one by one.

![The org chart in Claude Code. You are at the top, then Opus, who split the job. Under Opus: Haiku finds where jobs are claimed, two Sonnets add a feature and write its tests, and another Opus looks for a bug.](docs/org-chart.png)

<sub>A staged job: `/delegate` hired the team, `/manager` shows who is on what.</sub>

| Command | What it does |
| --- | --- |
| `/manager` | The org chart: who is on what, and why. `/manager off` sends it on leave |
| `/payroll` | The receipt: what each Claude cost, what your own would have cost alone |
| `/promote`, `/demote` | Overrules the last pick. The next prompt goes one up or down, and it remembers. If you already have a `/promote`, yours stays, and `/manager promote` does this |
| `/delegate <job>` | Splits a job across subagents that work at the same time |
| `opus: fix the race` | Asks for someone by name. `haiku:`, `sonnet:` and `fable:` work too |

The installer mentions two options you haven't set. Both are on: Haiku reading each prompt (off, the manager guesses from the words alone) and the line above the prompt. `/plugin configure middle-manager@middle-manager` changes them. `claude --debug` logs every decision.

## Product decisions

| Decision | Trade-off |
| --- | --- |
| **Your `/model` is the ceiling** | Nobody dearer than your own pick is brought in unless you ask for them by name, so on Sonnet there is little to save. In return there are no surprises on the bill. |
| **Haiku reads every prompt** | Half a second and $0.00014 each. Keyword rules were free and instant, but no rule knows what "yes" sets off. |
| **Switching goes on the bill** | A dearer Claude sometimes does an easy job because it already knows the conversation. The band says so when it happens. |
| **Only model and effort change** | It can't make Claude write less. It also never touches your prompts, your tools or the system prompt, and auto mode's safety check stays on every request. |
| **A stand-in thinks a step harder** | Slower: 14.5 seconds an exercise against 9.9. It took Sonnet from 30 to 33 of 34 on the first try. |
| **The receipt admits a loss** | When a session comes out dearer, `/payroll` says "The manager cost you", how much, and why. Its own pay is on there too. |

## Architecture

```mermaid
flowchart TD
  subgraph sizing [Sizing up]
    direction LR
    prompt["Your prompt or<br/>subagent's task"] --> judge["Haiku reads<br/>it once"] --> need["What, who<br/>and how long"]
  end
  subgraph staffing [Staffing]
    direction LR
    price["Price everyone<br/>good enough"] --> pick["Pick the<br/>cheapest"] --> effort["Set model<br/>and effort"]
  end
  subgraph working [Working]
    direction LR
    request["Claude Code<br/>sends the job"] --> answer["That Claude<br/>answers"] --> books["Its tokens go<br/>on the books"]
  end
  sizing --> staffing --> working
```

It all runs inside Claude Code on your machine, through plugin hooks on each turn, request, subagent and compaction. The books say who has how much of the conversation cached, which is what the next pick is priced on. Nothing goes anywhere Claude Code doesn't already send it, and the payroll and your corrections stay in Claude Code's plugin folder.

## Hard problems

**Switching can cost more than it saves.** A Claude that joins late reads the whole conversation at 12 to 80 times the price of remembering it. Always taking the cheapest one good enough saved 17.6% on the recorded sessions, but made 20 of the 137 dearer. [The policy](plugin/engine/staff.ts) now adds the catching up to each price and spreads it over the prompts probably still to come. It saves about the same, 11 sessions come out dearer, and Opus keeps 38% of the requests instead of 30%.

**A receipt that flattered itself.** `/payroll` has to guess what your own model would have cost, and its first guess was about 20% too high: it charged Opus for all the words Haiku and Sonnet had written. Holding [eight conversations twice](bench/live.ts), with and without the plugin, showed the mistake: cheaper Claudes write more for the same job, 1.7 times as much with the exercises counted in. With that taken out, the receipt came to 4% more than Opus alone really cost. Compacting was missing from it too, and is on it now.

**A judge that rambled.** Asked for a two-character grade, Haiku explained itself instead, and prompts waited 1.2 seconds. Held to a fixed shape it took 0.4, but took more long plans for senior work. Now it [says what the work is](plugin/engine/need.ts) in a few words and then grades it: 0.5 seconds, plans go back to Sonnet, and those words are what you read on the band.

**When a model says no.** On a subscription Sonnet can reach its limit while Opus still has room. Claude Code has no fallback for that, so the prompt failed, and on a Claude you never picked. Now [your own model](plugin/hooks/register.tsx) answers in the same turn and the other one is left alone for half an hour. If a turn is cut off all the same, "continue" counts as the same job, also when Claude Code says it after a limit has reset.

## Results

- **Cheaper on real sessions:** 17% on Opus (95% range 12 to 24%), 34% on Fable (27 to 42%), priced request by request on sessions the plugin wasn't tuned on. With the 5-minute cache that API keys get, 21% and 42%.
- **Cheaper live:** eight conversations held on real models cost **$1.56 instead of $1.88**. The best saved 42%, the worst cost 1% more. An answer took 9.5 seconds instead of 8.6.
- **Not quite as good on the first try:** 37 of 48 exercises against 42, and 47 against 48 with a second try. Those ran with an earlier version of the judge.
- **88 tests, no key needed:** 50 on the engine, 5 on what gets drawn on the terminal, desktop, VS Code and mobile, and 33 that run real Claude Code against [a scripted API](tests/e2e/api.ts). That one keeps a prompt cache per model like the real one, and can refuse, hang and fail on cue. They run on Linux, macOS and Windows for every push, and on the oldest Claude Code it supports.

Not measured yet: subagents, and real models that edit files and run commands. The live conversations could only read. Plans, edits, failures and refusals have only been tested against the scripted API.

## How it was built

1. **No proxy.** The well-known routers sit between Claude Code and the API. Plugin hooks can change the model of each request from the inside, so that is all this is.
2. **267 sessions as a wind tunnel.** Sessions people had shared, replayed through the engine. One half set the job sizes, the other half says what it saves.
3. **Exercises with tests.** Sonnet needed a step more effort to stand in for Opus, and jobs that are easy but long turned out not to be intern work.
4. **The same conversations, twice.** The receipt had been too kind to itself. Fixed, and still checked against the real thing.
5. **A judge that thinks first.** Less than half the wait, and it stopped mistaking long for hard.
6. **Filming the demo.** On camera the band squeezed "Haiku" onto two lines. No test had caught that.

## Tech stack

| Layer | Technology |
| --- | --- |
| Plugin | TypeScript and JSX as a Claude Code hooks module. No dependencies, no build step |
| Judge | Haiku 5.5 on your own login |
| Storage | Claude Code's plugin store: the payroll and your last 24 corrections |
| Tests | `node --test`, `claude plugin test`, real Claude Code against a scripted API, GitHub Actions |
| Benchmarks | [SWE-chat](https://arxiv.org/abs/2604.20779) sessions, [Aider's polyglot exercises](https://github.com/Aider-AI/polyglot-benchmark), eight scripted conversations |

## Run it locally

```sh
git clone https://github.com/bhnsadhu/middle-manager && cd middle-manager
npm install                          # Node 22.18 or newer; brings its own Claude Code
npm run check                        # types, and whether Claude Code accepts the plugin
npm test                             # all 88 tests, about 10 seconds, no key and no cost
claude --plugin-dir plugin           # try your copy
node bench/sessions.ts && node bench/replay.ts   # download the sessions, price them again
```

No keys or environment variables to set. Every push to `main` puts the site live. People who installed the plugin get a change once `version` goes up in [plugin.json](plugin/.claude-plugin/plugin.json).

## Project structure

```
plugin/
  engine/need.ts      how hard is it: the judge's question, and a guess if that fails
  engine/staff.ts     who gets it: prices, catching up, effort
  engine/office.ts    who is on what, who remembers what, refusals, getting stuck
  engine/payroll.ts   the books
  hooks/register.tsx  where it plugs into Claude Code, the band and the org chart
  skills/delegate/    /delegate
bench/                every measurement on this page, and how to repeat it
tests/                the engine, and real Claude Code against a scripted API
site/                 the live page: runs the engine above, takes its numbers from bench/
```

## What's next

What it doesn't do well:

- **Short sessions.** If your first prompts need three different Claudes, each has to read the conversation once, and `/payroll` starts with a loss. On Opus the recorded sessions fell behind 36 times and caught up again 23 times, 13 of those within two prompts.
- **Sonnet users.** With Sonnet as the ceiling only the small jobs can go to someone cheaper.
- **Bedrock, Google Cloud, Foundry.** `haiku` still means Haiku 4.5 there. The manager prices it as that, ten times Haiku 5.5, and gives it no conversation over 160K tokens. The savings on this page are for the Claude API.
- **Compacting.** Claude Code has your own model do it, whoever did the work, so it may have to read everything first. On Fable that was $69 of the $692. `/btw` and `/recap` work the same way, and those two aren't on the receipt.
- **Fewer suggestions.** Claude Code only guesses your next prompt, or sums up what you missed, when your own model gave the last answer.
- **Misread prompts.** "Show me the code for that" went to Haiku as something to look up, when it meant write it. `/promote` fixes the next one, and [a report](https://github.com/bhnsadhu/middle-manager/issues/new?template=wrong-pick.yml) can fix it for everyone.
- **Dollars.** The receipt goes by standard list prices, so it doesn't see that fast mode costs double. On a subscription, read it as how much lighter you are on your limits, not as money back.

Next to build: compacting by whoever remembers the conversation. Next to measure: real models that edit and run things, and what `/delegate` does to a big job.
