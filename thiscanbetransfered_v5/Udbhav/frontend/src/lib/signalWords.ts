// Plain words for safety-trend signals. Statistical terms stay in the expert sections.
import type { SignalRecord } from './api'

export const PRIORITY_TEXT: Record<SignalRecord['triage_priority'], { label: string; cls: string; sentence: string }> = {
  high: {
    label: 'Look into first',
    cls: 'bg-red-100 text-red-900',
    sentence: 'Experts should look at this first.',
  },
  medium: {
    label: 'Look into',
    cls: 'bg-amber-100 text-amber-950',
    sentence: 'Experts should look at this.',
  },
  low: {
    label: 'Keep watching',
    cls: 'bg-slate-100 text-slate-800',
    sentence: 'Nothing to act on yet; we keep watching it.',
  },
}

/** "Listed in SIDER 4.1: common (…)" and similar -> what it means for the reader. */
export function labelStatus(status: string): { label: string; cls: string; sentence: string } {
  const s = status.toLowerCase()
  if (s.startsWith('listed')) {
    return {
      label: 'Known side effect',
      cls: 'bg-emerald-50 text-emerald-900',
      sentence: 'It is already listed as a side effect of this medicine.',
    }
  }
  if (s.startsWith('not found') || s.startsWith('not listed') || s.includes('not on openfda label')) {
    return {
      label: 'Not on the label',
      cls: 'bg-orange-50 text-orange-900',
      sentence: 'It is not listed as a side effect of this medicine in the labels we checked, so it may be new.',
    }
  }
  return {
    label: 'Label not checked',
    cls: 'bg-slate-100 text-slate-800',
    sentence: 'We could not check whether the medicine’s label lists it.',
  }
}

/** "about 3 times as often", "more than 10 times as often": exact ratios stay in the expert view. */
export function howMuchMoreOften(prr: number): string {
  if (prr >= 10) return 'more than 10 times as often as'
  if (prr >= 1.95) return `about ${Math.round(prr)} times as often as`
  return 'a little more often than'
}

/** Medicine name for use mid-sentence: lowercase the words, but keep codes such as "Lot #SIM-26G" as written. */
export function inlineSalt(name: string): string {
  return name
    .split(/(\s+)/)
    .map((w) => (/[\d#]/.test(w) ? w : w.toLowerCase()))
    .join('')
}
