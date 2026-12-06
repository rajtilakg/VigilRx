import React, { useEffect } from 'react'
import { Printer, X } from 'lucide-react'
import { SignalRecord } from '../lib/api'
import { plainSymptom } from '../lib/plainLanguage'
import { PRIORITY_TEXT, howMuchMoreOften, inlineSalt, labelStatus } from '../lib/signalWords'

interface SignalDossierDrawerProps {
  signal: SignalRecord | null
  onClose: () => void
}

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[minmax(7rem,40%)_1fr] gap-3 border-b border-slate-100 py-2 last:border-b-0">
    <dt className="text-slate-600">{label}</dt>
    <dd className="text-slate-900">{children}</dd>
  </div>
)

export const SignalDossierDrawer: React.FC<SignalDossierDrawerProps> = ({ signal, onClose }) => {
  useEffect(() => {
    if (!signal) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [signal, onClose])

  if (!signal) return null
  const plain = plainSymptom(signal.meddra_pt)
  const salt = inlineSalt(signal.display_salt)
  const priority = PRIORITY_TEXT[signal.triage_priority]
  const status = labelStatus(signal.expectedness_status)
  const serious =
    signal.seriousness_share_pct !== null && signal.seriousness_share_pct !== undefined
      ? `${signal.seriousness_share_pct}% of the reports that said whether it was serious were serious.`
      : 'Not enough reports said whether it was serious.'

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="signal-title"
        onClick={(e) => e.stopPropagation()}
        className="h-full w-full max-w-xl space-y-6 overflow-y-auto bg-white p-6 shadow-2xl sm:p-8"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <h2 id="signal-title" className="text-2xl font-bold text-slate-900">
              {plain} <span className="font-normal text-slate-700">with {salt}</span>
            </h2>
            <div className="flex flex-wrap gap-2">
              <span className={`rounded-full px-3 py-0.5 font-medium ${priority.cls}`}>{priority.label}</span>
              <span className={`rounded-full px-3 py-0.5 ${status.cls}`}>{status.label}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        <section className="space-y-3">
          <h3 className="text-lg font-semibold text-slate-900">What this means</h3>
          <ul className="list-disc space-y-2 pl-5 text-slate-800">
            <li>
              {signal.report_count} people reported {plain.toLowerCase()} while taking {salt}. That is {howMuchMoreOften(signal.prr)} people
              taking other medicines reported it.
            </li>
            <li>{status.sentence}</li>
            <li>{serious}</li>
            {signal.top_city && (
              <li>
                Most reports came from {signal.top_city}
                {signal.enrichment_ratio ? `, more than expected for a place of its size` : ''}.
              </li>
            )}
            <li>{priority.sentence}</li>
          </ul>
          <p className="text-slate-600">
            A pattern like this does not prove that the medicine causes the problem. If you take {salt}, do not stop it
            because of this page. Talk to your doctor.
          </p>
        </section>

        <details className="rounded-xl border border-slate-200 p-4">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-slate-900">
            Details for safety experts
          </summary>
          <dl className="mt-3">
            <Fact label="Preferred term">{signal.meddra_pt}</Fact>
            <Fact label="Reports (a)">{signal.report_count}</Fact>
            <Fact label="PRR (95% CI)">
              {signal.prr} ({signal.prr_ci_lower}–{signal.prr_ci_upper})
            </Fact>
            <Fact label="ROR (95% CI)">
              {signal.ror} ({signal.ror_ci_lower}–{signal.ror_ci_upper})
            </Fact>
            <Fact label="IC₀₂₅ (approx.)">{signal.ic_025}</Fact>
            <Fact label="Strength">{signal.statistical_strength}</Fact>
            <Fact label="2×2 table">
              a={signal.contingency.a}, b={signal.contingency.b}, c={signal.contingency.c}, d={signal.contingency.d} (N=
              {signal.contingency.n_total})
            </Fact>
            <Fact label="Completeness">
              {signal.clinical_completeness_label} ({signal.clinical_completeness_pct}% with onset and dechallenge)
            </Fact>
            <Fact label="Seriousness">
              {signal.seriousness_share_pct ?? '—'}% (known n={signal.serious_known_count}; undetermined{' '}
              {signal.undetermined_count})
            </Fact>
            {signal.top_city && (
              <Fact label="Geographic cluster">
                {signal.top_city}
                {signal.poisson_fdr_p != null &&
                  `, BH-FDR p=${signal.poisson_fdr_p.toExponential(1)} across ${signal.cities_tested} cities`}
              </Fact>
            )}
            <Fact label="Reference status">{signal.expectedness_status}</Fact>
            <Fact label="Priority rule">{signal.priority_rule_reason}</Fact>
            <Fact label="Dataset">{signal.cohort_label}</Fact>
          </dl>
        </details>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
        >
          <Printer className="h-5 w-5" />
          Print
        </button>
      </div>
    </div>
  )
}
