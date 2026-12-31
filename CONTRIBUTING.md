# Contributing

The most useful thing you can send is a wrong pick: a prompt that was too much for the Claude who got it, or one that didn't need Opus. [Report it](https://github.com/bhnsadhu/middle-manager/issues/new?template=wrong-pick.yml) with what you typed, who got it and who should have.

## Changing the code

```sh
npm install                  # Node 22.18 or newer; brings its own Claude Code
npm run check                # types, and whether Claude Code accepts the plugin
npm test                     # every test, about 10 seconds, no key and no cost
claude --plugin-dir plugin   # try your copy
```

- **What is in `plugin/` is what people install.** No dependencies and no build step. Please keep it that way.
- **If you change who gets what** ([staff.ts](plugin/engine/staff.ts), [tiers.ts](plugin/engine/tiers.ts)), price the recorded sessions before and after, and put both in the pull request. Settle numbers on one half of them and report the other:

  ```sh
  node bench/sessions.ts        # downloads them once, about 20 seconds
  node bench/replay.ts --fit    # settle things here
  node bench/replay.ts          # report this
  ```

- **If you change what the judge is asked** ([need.ts](plugin/engine/need.ts)), its answers in `bench/decisions.json` are out of date. `node bench/judge.ts 300` asks again on your own login, for about 26 cents at list price.
- **What went wrong once gets a test.** [tests/e2e](tests/e2e) runs real Claude Code against a scripted API. A prompt scripts its own answers: in `build it [[2M]] [[tools:3]]` the judge says "2M" and the model calls three tools.
- **A new number needs a command that repeats it.** [bench/README.md](bench/README.md) says how each one was measured.
