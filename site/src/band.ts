import type { Desk } from '../../plugin/engine/office.ts'
import { nameOf } from '../../plugin/engine/tiers.ts'
import { reasonFor } from '../../plugin/engine/voice.ts'

/** The line the plugin draws above the prompt: who, how hard they think, and why. */
export function band(desk: Desk): string {
  const { tier, effort } = desk.job!
  return `<span class="who"><b class="is-${tier}">${nameOf(tier)}</b> <i>${effort}</i></span> <span class="why">${reasonFor(desk)}</span>`
}
