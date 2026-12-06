import React, { useMemo, useState } from 'react'
import { ArrowDown, ChevronRight, Download } from 'lucide-react'
import { SignalRecord } from '../lib/api'
import { downloadCsv } from '../lib/caseExport'
import { plainSymptom } from '../lib/plainLanguage'
import { PRIORITY_TEXT, STABILITY_TEXT, formatPOrQ, labelStatus } from '../lib/signalWords'
import { tr } from '../lib/lang'

// Expert table of disproportionality signals. Each row: what, how many reports, how strong
// (PRR + 95% CI), how certain (IC025), and what the label says. Rows open the signal dossier.

interface Props {
  signals: SignalRecord[]
  onSelectSignal: (s: SignalRecord) => void
}

type SortKey = 'priority' | 'reports' | 'prr' | 'ic'

const SORTS: { key: SortKey; en: string; hi: string }[] = [
  { key: 'priority', en: 'Priority', hi: 'प्राथमिकता' },
  { key: 'reports', en: 'Most reports', hi: 'सबसे ज़्यादा रिपोर्टें' },
  { key: 'prr', en: 'Strongest (PRR)', hi: 'सबसे मज़बूत (PRR)' },
  { key: 'ic', en: 'Most certain (IC₀₂₅)', hi: 'सबसे पक्का (IC₀₂₅)' },
]

const PRIORITY_RANK: Record<SignalRecord['triage_priority'], number> = { high: 0, medium: 1, low: 2 }
const PRIORITY_BAR: Record<SignalRecord['triage_priority'], string> = {
  high: 'bg-red-700',
  medium: 'bg-amber-500',
  low: 'bg-slate-300',
}
const SHOW_FIRST = 10

const fmt = (v: number) => (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v.toFixed(2))
// Only re-case names that arrive all-caps or all-lower; keep mixed case such as "Lot #SIM-26G".
const titleCase = (s: string) =>
  s === s.toUpperCase() || s === s.toLowerCase()
    ? s.toLowerCase().replace(/(^|[\s\-+/(])([a-z])/g, (_m, p, c) => p + c.toUpperCase())
    : s
// Upper CI bounds explode when the comparison group has almost no cases; past 1,000 the exact number
// says nothing more than "very imprecise", so show "> 1,000" (exact value stays in the tooltip/dossier).
const fmtUpper = (v: number) => (v > 1000 ? '>1,000' : fmt(v))

function sortSignals(list: SignalRecord[], key: SortKey): SignalRecord[] {
  const out = [...list]
  const byPriority = (a: SignalRecord, b: SignalRecord) =>
    PRIORITY_RANK[a.triage_priority] - PRIORITY_RANK[b.triage_priority] || b.ic_025 - a.ic_025
  out.sort((a, b) => {
    if (key === 'reports') return b.report_count - a.report_count || byPriority(a, b)
    if (key === 'prr') return b.prr - a.prr || byPriority(a, b)
    if (key === 'ic') return b.ic_025 - a.ic_025 || byPriority(a, b)
    return byPriority(a, b) || b.report_count - a.report_count
  })
  return out
}

const HeadCell: React.FC<{ title: string; hint: string; right?: boolean; active?: boolean }> = ({
  title,
  hint,
  right,
  active,
}) => (
  <th scope="col" className={`px-3 py-2.5 align-bottom font-semibold ${right ? 'text-right' : 'text-left'}`}>
    <span className={`inline-flex items-center gap-1 ${active ? 'text-[#0F766E]' : 'text-slate-900'}`}>
      {title}
      {active && <ArrowDown className="h-4 w-4" aria-label={tr('sorted by this column', 'इसी कॉलम से क्रम')} />}
    </span>
    <span className="block text-sm font-normal text-slate-600">{hint}</span>
  </th>
)

export const RankedSignalsTable: React.FC<Props> = ({ signals, onSelectSignal }) => {
  const [sortKey, setSortKey] = useState<SortKey>('priority')
  const [showAll, setShowAll] = useState(false)
  const sorted = useMemo(() => sortSignals(signals, sortKey), [signals, sortKey])
  if (!sorted.length) return <p className="text-slate-700">{tr('No signals for these filters.', 'इन फ़िल्टरों के लिए कोई संकेत नहीं।')}</p>
  const rows = showAll ? sorted : sorted.slice(0, SHOW_FIRST)

  return (
    <div className="space-y-4">
      {/* Sort control + CSV export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tr('Sort signals by', 'संकेतों का क्रम')}>
          <span className="text-sm text-slate-700">{tr('Sort by', 'क्रम')}</span>
          {SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={sortKey === s.key}
              onClick={() => setSortKey(s.key)}
              className={`min-h-9 rounded-full border px-3 text-sm font-medium cursor-pointer ${
                sortKey === s.key
                  ? 'border-[#0F766E] bg-[#0F766E] text-white'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {tr(s.en, s.hi)}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() =>
            downloadCsv(
              'vigilrx-signals.csv',
              [
                'Medicine',
                'Symptom',
                'MedDRA_PT',
                'Reports',
                'Expected',
                'PRR',
                'PRR_CI_Low',
                'PRR_CI_High',
                'IC025',
                'FDR_q',
                'Stability',
                'Priority',
                'Label_Status',
              ],
              sorted.map((s) => [
                s.display_salt,
                plainSymptom(s.meddra_pt),
                s.meddra_pt,
                s.report_count,
                s.expected_count ?? '',
                s.prr,
                s.prr_ci_lower,
                s.prr_ci_upper,
                s.ic_025,
                s.fdr_q_value ?? '',
                s.evidence_stability ?? '',
                s.triage_priority,
                s.expectedness_status,
              ])
            )
          }
          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {tr('Export CSV', 'CSV डाउनलोड')}
        </button>
      </div>

      {/* Desktop / tablet: table */}
      <div className="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
        <table className="w-full border-collapse text-left">
          <thead className="border-b-2 border-slate-200 bg-slate-50">
            <tr>
              <th scope="col" className="w-10 px-3 py-2.5 align-bottom font-semibold text-slate-900">
                #
              </th>
              <HeadCell
                title={tr('Medicine → side effect', 'दवा → साइड इफ़ेक्ट')}
                hint={tr('MedDRA term · top city', 'MedDRA शब्द · सबसे ज़्यादा किस शहर से')}
              />
              <HeadCell title={tr('Reports', 'रिपोर्टें')} hint={tr('cases (a)', 'मामले (a)')} right active={sortKey === 'reports'} />
              <HeadCell title="PRR" hint={tr('95% range below', 'नीचे 95% दायरा')} right active={sortKey === 'prr'} />
              <HeadCell title="IC₀₂₅" hint={tr('> 0 · FDR q below', '> 0 · नीचे FDR q')} right active={sortKey === 'ic'} />
              <HeadCell
                title={tr('Status', 'स्थिति')}
                hint={tr('priority · stability', 'प्राथमिकता · स्थिरता')}
                active={sortKey === 'priority'}
              />
              <th scope="col" className="w-8">
                <span className="sr-only">{tr('Open', 'खोलें')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s, i) => {
              const p = PRIORITY_TEXT[s.triage_priority]
              const status = labelStatus(s.expectedness_status)
              const plain = plainSymptom(s.meddra_pt)
              const open = () => onSelectSignal(s)
              return (
                <tr
                  key={s.signal_id}
                  tabIndex={0}
                  onClick={open}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      open()
                    }
                  }}
                  aria-label={tr(
                    `${s.display_salt}, ${plain}. ${s.report_count} reports, PRR ${s.prr}, ${p.label}. Open details.`,
                    `${s.display_salt}, ${plain}। ${s.report_count} रिपोर्टें, PRR ${s.prr}, ${p.label}। विवरण खोलें।`
                  )}
                  className="group cursor-pointer border-b border-slate-100 last:border-b-0 even:bg-slate-50/60 hover:bg-teal-50 focus-visible:bg-teal-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0F766E]"
                >
                  <td className="relative px-3 py-2.5 align-top tabular-nums text-slate-600">
                    <span className={`absolute inset-y-0 left-0 w-1.5 ${PRIORITY_BAR[s.triage_priority]}`} aria-hidden="true" />
                    {i + 1}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="font-semibold text-slate-900">{titleCase(s.display_salt)}</div>
                    <div className="text-slate-800">{plain}</div>
                    <div className="text-sm text-slate-500">
                      {[
                        plain.toLowerCase() !== s.meddra_pt.toLowerCase() ? s.meddra_pt : '',
                        s.top_city ? tr(`most from ${s.top_city.split(',')[0]}`, `ज़्यादातर ${s.top_city.split(',')[0]} से`) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right align-top text-lg font-semibold tabular-nums text-slate-900">
                    {s.report_count.toLocaleString()}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums">
                    <div className="text-lg font-semibold text-slate-900">{fmt(s.prr)}×</div>
                    <div className="text-sm text-slate-600">
                      {fmt(s.prr_ci_lower)} {tr('to', 'से')} {fmtUpper(s.prr_ci_upper)}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums">
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 font-semibold ${
                        s.ic_025 > 0 ? 'bg-teal-50 text-teal-900' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {s.ic_025 > 0 ? '+' : ''}
                      {s.ic_025.toFixed(2)}
                    </span>
                    {s.fdr_q_value != null && (
                      <div className="mt-0.5 text-xs text-slate-500">q={formatPOrQ(s.fdr_q_value)}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex flex-col items-start gap-1" title={s.expectedness_status}>
                      <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${p.cls}`}>
                        {p.label}
                      </span>
                      <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs ${status.cls}`}>
                        {status.label}
                      </span>
                      {s.evidence_stability && (
                        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${STABILITY_TEXT[s.evidence_stability].cls}`}>
                          {STABILITY_TEXT[s.evidence_stability].label}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-3 align-middle">
                    <ChevronRight className="h-5 w-5 text-slate-400 group-hover:text-[#0F766E]" aria-hidden="true" />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Phone: one card per signal */}
      <ul className="space-y-3 md:hidden">
        {rows.map((s, i) => {
          const p = PRIORITY_TEXT[s.triage_priority]
          const status = labelStatus(s.expectedness_status)
          return (
            <li key={s.signal_id}>
              <button
                type="button"
                onClick={() => onSelectSignal(s)}
                className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white p-4 pl-5 text-left hover:bg-teal-50 cursor-pointer"
              >
                <span className={`absolute inset-y-0 left-0 w-1.5 ${PRIORITY_BAR[s.triage_priority]}`} aria-hidden="true" />
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm text-slate-500">#{i + 1}</div>
                    <div className="font-semibold text-slate-900">{titleCase(s.display_salt)}</div>
                    <div className="text-slate-800">{plainSymptom(s.meddra_pt)}</div>
                  </div>
                  <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-xs text-slate-600">{tr('Reports', 'रिपोर्टें')}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{s.report_count}</dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-xs text-slate-600">PRR</dt>
                    <dd className="text-lg font-semibold tabular-nums">{fmt(s.prr)}×</dd>
                    <dd className="text-xs tabular-nums text-slate-600">
                      {fmt(s.prr_ci_lower)} {tr('to', 'से')} {fmtUpper(s.prr_ci_upper)}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-xs text-slate-600">IC₀₂₅</dt>
                    <dd className="text-lg font-semibold tabular-nums">{s.ic_025.toFixed(2)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${p.cls}`}>{p.label}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-sm ${status.cls}`}>{status.label}</span>
                </div>
              </button>
            </li>
          )
        })}
      </ul>

      {sorted.length > SHOW_FIRST && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
        >
          {showAll ? tr('Show fewer', 'कम दिखाएँ') : tr(`Show all ${sorted.length}`, `सभी ${sorted.length} दिखाएँ`)}
        </button>
      )}

      {/* How to read */}
      <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
        <p className="font-semibold text-slate-900">{tr('How to read this table', 'यह तालिका कैसे पढ़ें')}</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>
            <b>PRR</b>:{' '}
            {tr(
              'how many times more often this side effect is reported with this medicine than with all others. Under it is the 95% range; a lower end of 2 or more is a clear signal.',
              'यह साइड इफ़ेक्ट बाकी सब दवाओं के मुकाबले इस दवा के साथ कितने गुना ज़्यादा बताया गया। नीचे 95% दायरा है; अगर उसका निचला सिरा 2 या ज़्यादा है, तो यह साफ़ संकेत है।'
            )}
          </li>
          <li>
            <b>IC₀₂₅</b>:{' '}
            {tr(
              'a cautious (Bayesian) score. Above 0 means the pattern holds even after allowing for small numbers.',
              'एक सावधान (Bayesian) स्कोर। 0 से ऊपर का मतलब है कि छोटी संख्याओं को ध्यान में रखने के बाद भी पैटर्न बना रहता है।'
            )}
          </li>
          <li>
            {tr('The coloured edge shows priority:', 'रंगीन किनारा प्राथमिकता बताता है:')}{' '}
            <span className="font-medium text-red-800">{tr('red', 'लाल')}</span> {PRIORITY_TEXT.high.label.toLowerCase()},{' '}
            <span className="font-medium text-amber-700">{tr('amber', 'पीला')}</span> {PRIORITY_TEXT.medium.label.toLowerCase()},{' '}
            <span className="font-medium text-slate-600">{tr('grey', 'स्लेटी')}</span> {PRIORITY_TEXT.low.label.toLowerCase()}.{' '}
            {tr('Click a row for the full evidence.', 'पूरे सबूत के लिए किसी पंक्ति पर क्लिक करें।')}
          </li>
        </ul>
      </div>
    </div>
  )
}
