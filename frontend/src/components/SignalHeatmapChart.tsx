import React, { useMemo, useState } from 'react'
import { HeatmapCell, HeatmapMatrix, SignalRecord } from '../lib/api'
import { plainSymptom } from '../lib/plainLanguage'
import { STABILITY_TEXT, formatPOrQ, saltTitle } from '../lib/signalWords'
import { num, tr } from '../lib/lang'

interface Props {
  heatmap?: HeatmapMatrix | null
  signals: SignalRecord[]
  onSelectSignal: (s: SignalRecord) => void
}

const fmtPrr = (v: number) => (v >= 100 ? Math.round(v).toString() : v >= 10 ? v.toFixed(1) : v.toFixed(1))

function cellClasses(cell: HeatmapCell): string {
  if (cell.status === 'zero') {
    return 'bg-slate-50/70 text-slate-300 border-slate-100'
  }
  if (cell.status === 'suppressed') {
    return 'bg-[repeating-linear-gradient(135deg,#F8FAFC,#F8FAFC_4px,#E2E8F0_4px,#E2E8F0_6px)] text-slate-500 border-slate-200'
  }
  const prr = cell.prr ?? 1
  if (cell.triage_priority === 'high') {
    return 'bg-[#B91C1C] text-white border-red-800 hover:bg-red-800'
  }
  if (cell.triage_priority === 'medium' || prr >= 3) {
    return 'bg-[#D97706] text-white border-amber-700 hover:bg-amber-700'
  }
  if (prr >= 1.5) {
    return 'bg-[#0F766E] text-white border-teal-800 hover:bg-teal-800'
  }
  return 'bg-teal-100 text-teal-950 border-teal-200 hover:bg-teal-200'
}

export const SignalHeatmapChart: React.FC<Props> = ({ heatmap, signals, onSelectSignal }) => {
  const [hovered, setHovered] = useState<{ drug: string; cell: HeatmapCell } | null>(null)

  const signalById = useMemo(() => {
    const map = new Map<string, SignalRecord>()
    for (const s of signals) map.set(s.signal_id, s)
    return map
  }, [signals])

  const cellMap = useMemo(() => {
    const map = new Map<string, HeatmapCell>()
    for (const c of heatmap?.cells ?? []) {
      map.set(`${c.canonical_salt}::${c.meddra_pt}`, c)
    }
    return map
  }, [heatmap])

  if (!heatmap || !heatmap.drugs.length || !heatmap.symptoms.length) {
    return (
      <p className="py-6 text-slate-700">
        {tr('Not enough data to draw a medicine-by-symptom matrix for these filters.', 'इन फ़िल्टरों के लिए मैट्रिक्स बनाने लायक डेटा नहीं है।')}
      </p>
    )
  }

  return (
    <div className="space-y-3">
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700 sm:text-sm">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded bg-[#B91C1C]" />
          {tr('Look into first', 'पहले जाँचें')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded bg-[#D97706]" />
          {tr('Look into / ≥3×', 'जाँचें / ≥3×')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded bg-[#0F766E]" />
          {tr('Elevated (≥1.5×)', 'बढ़ा हुआ (≥1.5×)')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded border border-teal-200 bg-teal-100" />
          {tr('Baseline (≥5)', 'सामान्य (≥5)')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded border border-slate-200 bg-[repeating-linear-gradient(135deg,#F8FAFC,#F8FAFC_3px,#CBD5E1_3px,#CBD5E1_5px)]" />
          {tr('<5 hidden', '<5 छिपाया गया')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded border border-slate-200 bg-slate-50" />
          {tr('0 reports', '0 रिपोर्ट')}
        </span>
      </div>

      {/* Scrollable matrix on narrow screens */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[540px] border-separate border-spacing-1 p-1.5 text-left">
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-10 bg-white px-2 py-2 text-xs font-semibold text-slate-700 sm:text-sm"
              >
                {tr('Medicine ↓ / Side effect →', 'दवा ↓ / साइड इफ़ेक्ट →')}
              </th>
              {heatmap.symptoms.map((pt) => {
                const plain = plainSymptom(pt)
                return (
                  <th
                    key={pt}
                    scope="col"
                    title={plain.toLowerCase() !== pt.toLowerCase() ? `${plain} (${pt})` : pt}
                    className="min-w-[80px] px-1.5 py-2 text-center align-bottom text-xs font-semibold leading-tight text-slate-800"
                  >
                    <span className="line-clamp-2 break-words">{plain}</span>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {heatmap.drugs.map((drug) => (
              <tr key={drug.canonical_salt}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 whitespace-nowrap bg-white px-2 py-1.5 text-xs font-semibold text-slate-900 sm:text-sm"
                >
                  {saltTitle(drug.display_salt)}
                </th>
                {heatmap.symptoms.map((pt) => {
                  const cell: HeatmapCell = cellMap.get(`${drug.canonical_salt}::${pt}`) ?? {
                    canonical_salt: drug.canonical_salt,
                    meddra_pt: pt,
                    status: 'zero',
                    report_count: 0,
                  }
                  const linked = cell.signal_id ? signalById.get(cell.signal_id) : undefined
                  const plain = plainSymptom(pt)
                  const clickable = Boolean(linked)

                  return (
                    <td key={pt} className="p-0">
                      <button
                        type="button"
                        disabled={!clickable}
                        onClick={() => linked && onSelectSignal(linked)}
                        onMouseEnter={() => setHovered({ drug: saltTitle(drug.display_salt), cell })}
                        onFocus={() => setHovered({ drug: saltTitle(drug.display_salt), cell })}
                        aria-label={
                          cell.status === 'signal'
                            ? `${saltTitle(drug.display_salt)}, ${plain}: ${cell.report_count} reports, PRR ${cell.prr ?? 'n/a'}.`
                            : cell.status === 'suppressed'
                              ? `${saltTitle(drug.display_salt)}, ${plain}: fewer than 5 reports, hidden for privacy.`
                              : `${saltTitle(drug.display_salt)}, ${plain}: 0 reports.`
                        }
                        className={`flex h-12 w-full flex-col items-center justify-center rounded-lg border px-1 text-center transition-colors ${cellClasses(cell)} ${
                          clickable ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0F766E]' : 'cursor-default'
                        }`}
                      >
                        {cell.status === 'signal' && (
                          <>
                            <span className="text-xs font-bold leading-none tabular-nums">
                              {cell.prr != null ? `${fmtPrr(cell.prr)}×` : num(cell.report_count ?? 0)}
                            </span>
                            <span className="mt-0.5 text-[10px] leading-none opacity-85 tabular-nums">
                              n={num(cell.report_count ?? 0)}
                            </span>
                          </>
                        )}
                        {cell.status === 'suppressed' && (
                          <span className="text-[11px] font-medium tabular-nums">&lt;5</span>
                        )}
                        {cell.status === 'zero' && <span className="text-xs">·</span>}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Live readout bar (accessible on both desktop hover and mobile tap/focus) */}
      <div className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800">
        {hovered ? (
          hovered.cell.status === 'signal' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-900">{hovered.drug}</span> →{' '}
                <span className="font-semibold text-slate-900">{plainSymptom(hovered.cell.meddra_pt)}</span>
                {plainSymptom(hovered.cell.meddra_pt).toLowerCase() !== hovered.cell.meddra_pt.toLowerCase() && (
                  <span className="text-slate-500"> ({hovered.cell.meddra_pt})</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-slate-700 sm:text-sm">
                <span>
                  <b>{num(hovered.cell.report_count ?? 0)}</b> {tr('reports', 'रिपोर्टें')}
                </span>
                {hovered.cell.prr != null && (
                  <span>
                    PRR <b>{hovered.cell.prr}×</b>
                  </span>
                )}
                {hovered.cell.ic_025 != null && (
                  <span>
                    IC₀₂₅ <b>{hovered.cell.ic_025 > 0 ? `+${hovered.cell.ic_025}` : hovered.cell.ic_025}</b>
                  </span>
                )}
                {hovered.cell.fdr_q_value != null && (
                  <span>
                    FDR q <b>{formatPOrQ(hovered.cell.fdr_q_value)}</b>
                  </span>
                )}
                {hovered.cell.evidence_stability && (
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STABILITY_TEXT[hovered.cell.evidence_stability].cls}`}>
                    {STABILITY_TEXT[hovered.cell.evidence_stability].label}
                  </span>
                )}
              </div>
            </div>
          ) : hovered.cell.status === 'suppressed' ? (
            <span>
              <b>{hovered.drug}</b> → <b>{plainSymptom(hovered.cell.meddra_pt)}</b>:{' '}
              {tr('Fewer than 5 reports — hidden to protect privacy.', '5 से कम रिपोर्टें — निजता के लिए छिपाया गया।')}
            </span>
          ) : (
            <span>
              <b>{hovered.drug}</b> → <b>{plainSymptom(hovered.cell.meddra_pt)}</b>:{' '}
              {tr('0 reports in this dataset.', 'इस डेटा में 0 रिपोर्टें।')}
            </span>
          )
        ) : (
          <span className="text-slate-600">
            {tr(
              'Hover over any square to read the numbers, or tap a coloured square to open the full evidence.',
              'संख्याएँ देखने के लिए किसी खाने पर जाएँ, या पूरे सबूत खोलने के लिए किसी रंगीन खाने पर टैप करें।'
            )}
          </span>
        )}
      </div>
    </div>
  )
}
