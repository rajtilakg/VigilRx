import React, { useMemo, useState } from 'react'
import { SignalRecord } from '../lib/api'
import { plainSymptom } from '../lib/plainLanguage'
import { PRIORITY_TEXT, STABILITY_TEXT, formatPOrQ } from '../lib/signalWords'
import { tr } from '../lib/lang'

// Forest plot: one row per medicine-side effect pair. Dot = PRR (how many times more often it is
// reported with this medicine than with others), line = its 95% confidence interval, on a log scale.
// Rows whose whole line sits right of the dashed 2x line are the clearest signals.

interface Props {
  signals: SignalRecord[]
  onSelectSignal: (s: SignalRecord) => void
}

const DOT: Record<SignalRecord['triage_priority'], string> = {
  high: 'bg-red-700',
  medium: 'bg-amber-600',
  low: 'bg-slate-500',
}
const LINE: Record<SignalRecord['triage_priority'], string> = {
  high: 'bg-red-700/70',
  medium: 'bg-amber-600/70',
  low: 'bg-slate-500/70',
}
const SHOW_FIRST = 12
const fmt = (v: number) =>
  v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v.toFixed(2).replace(/\.?0+$/, '')
const TICKS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]

export const SignalForestPlot: React.FC<Props> = ({ signals, onSelectSignal }) => {
  const [showAll, setShowAll] = useState(false)
  const sorted = useMemo(
    () => [...signals].sort((a, b) => b.prr_ci_lower - a.prr_ci_lower || b.prr - a.prr),
    [signals]
  )
  if (!sorted.length) return <p className="text-slate-700">{tr('No signals for these filters.', 'इन फ़िल्टरों के लिए कोई संकेत नहीं।')}</p>

  const top = Math.max(...sorted.map((s) => Math.max(s.prr_ci_upper, s.prr)), 4)
  const max = TICKS.find((t) => t >= top) ?? 1000
  const min = 0.5
  const pos = (v: number) => {
    const c = Math.min(Math.max(v, min), max)
    return ((Math.log(c) - Math.log(min)) / (Math.log(max) - Math.log(min))) * 100
  }
  // Keep axis labels from crowding: at most ~6 ticks.
  const allTicks = TICKS.filter((t) => t <= max)
  const ticks = allTicks.length > 6 ? allTicks.filter((t) => [1, 2, 10, 100, 1000].includes(t) || t === max) : allTicks
  const rows = showAll ? sorted : sorted.slice(0, SHOW_FIRST)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700" aria-label={tr('Legend', 'संकेत-सूची')}>
        {(['high', 'medium', 'low'] as const).map((p) => (
          <span key={p} className="inline-flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-full ${DOT[p]}`} />
            {PRIORITY_TEXT[p].label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-5 bg-slate-500" /> {tr('95% range', '95% दायरा')}
        </span>
      </div>

      <div>
        {/* Axis: same width and inset as every row's track below */}
        <div className="relative mx-1.5 h-5 text-sm text-slate-600">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2 tabular-nums" style={{ left: `${pos(t)}%` }}>
              {t}×
            </span>
          ))}
        </div>

        <ul className="divide-y divide-slate-100 border-y border-slate-200">
          {rows.map((s) => {
            const lo = pos(s.prr_ci_lower)
            const hi = pos(s.prr_ci_upper)
            const clipped = s.prr_ci_upper > max
            const plain = plainSymptom(s.meddra_pt)
            const qStr = s.fdr_q_value != null ? `, FDR q ${formatPOrQ(s.fdr_q_value)}` : ''
            const stab = s.evidence_stability ? STABILITY_TEXT[s.evidence_stability] : null
            const tip = `${s.display_salt} · ${plain} (${s.meddra_pt}): ${s.report_count} ${tr('reports', 'रिपोर्टें')}, PRR ${s.prr} (95% CI ${s.prr_ci_lower}–${s.prr_ci_upper}), IC025 ${s.ic_025}${qStr}`
            return (
              <li key={s.signal_id}>
                <button
                  type="button"
                  onClick={() => onSelectSignal(s)}
                  title={tip}
                  aria-label={`${tip}. ${PRIORITY_TEXT[s.triage_priority].label}. ${tr('Open details.', 'विवरण खोलें।')}`}
                  className="group block w-full py-2.5 text-left hover:bg-slate-50 focus-visible:bg-slate-50 cursor-pointer"
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-900">
                      <span className="font-medium">
                        {s.display_salt} <span className="font-normal text-slate-600">· {plain}</span>
                      </span>
                      {s.evidence_stability === 'limited' && stab && (
                        <span className={`rounded-full px-2 py-0.5 text-xs ${stab.cls}`}>{stab.label}</span>
                      )}
                    </span>
                    <span className="shrink-0 tabular-nums text-slate-800">
                      {fmt(s.prr)}×{' '}
                      <span className="hidden text-sm text-slate-600 sm:inline">
                        ({fmt(s.prr_ci_lower)}–{fmt(s.prr_ci_upper)})
                      </span>
                    </span>
                  </span>
                  <span className="relative mx-1.5 mt-1 block h-5">
                    {/* reference lines: 1x (no difference) and 2x (usual signal threshold) */}
                    <span className="absolute inset-y-0 w-px bg-slate-400" style={{ left: `${pos(1)}%` }} />
                    <span
                      className="absolute inset-y-0 border-l border-dashed border-slate-400"
                      style={{ left: `${pos(2)}%` }}
                    />
                    <span
                      className={`absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full ${LINE[s.triage_priority]}`}
                      style={{ left: `${lo}%`, width: `${Math.max(hi - lo, 0.5)}%` }}
                    />
                    {clipped && (
                      <span className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-2 text-sm text-slate-600">
                        ›
                      </span>
                    )}
                    <span
                      className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white transition-transform group-hover:scale-125 ${DOT[s.triage_priority]}`}
                      style={{ left: `${pos(s.prr)}%` }}
                    />
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <p className="text-sm text-slate-600">
        {tr(
          'Dot and number: PRR, how many times more often it is reported with this medicine. Line: the 95% interval, on a log scale. Solid line at 1× = no difference; dashed line at 2× = the usual signal threshold. Sorted by the lower end of the interval. Tap a row for details.',
          'बिंदु और संख्या: PRR, यानी इस दवा के साथ यह कितने गुना ज़्यादा बताया गया। रेखा: 95% दायरा, log पैमाने पर। 1× पर सीधी रेखा = कोई फ़र्क नहीं; 2× पर डैश वाली रेखा = संकेत की आम सीमा। दायरे के निचले सिरे के हिसाब से क्रम। विवरण के लिए किसी पंक्ति पर टैप करें।'
        )}
      </p>
      {sorted.length > SHOW_FIRST && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
        >
          {showAll ? tr('Show fewer', 'कम दिखाएँ') : tr(`Show all ${sorted.length}`, `सभी ${sorted.length} दिखाएँ`)}
        </button>
      )}
    </div>
  )
}
