import React, { useEffect } from 'react'
import { Download, Printer, X } from 'lucide-react'
import { SignalRecord } from '../lib/api'
import { plainSymptom } from '../lib/plainLanguage'
import {
  PRIORITY_TEXT,
  STABILITY_TEXT,
  cohortLabelText,
  completenessText,
  formatPOrQ,
  howMuchMoreOften,
  inlineSalt,
  labelStatus,
  priorityRuleText,
  strengthText,
} from '../lib/signalWords'
import { getLang, num, tr } from '../lib/lang'
import { buildSignalRecord, downloadCsv, downloadJson } from '../lib/caseExport'

interface SignalDossierDrawerProps {
  signal: SignalRecord | null
  onClose: () => void
}

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[minmax(7rem,42%)_1fr] gap-3 border-b border-slate-100 py-2 text-sm last:border-b-0">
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
  const stability = signal.evidence_stability ? STABILITY_TEXT[signal.evidence_stability] : null
  const hi = getLang() === 'hi'

  const expected =
    signal.expected_count && signal.expected_count > 0
      ? signal.expected_count
      : Number(
          (
            ((signal.contingency.a + signal.contingency.b) * (signal.contingency.a + signal.contingency.c)) /
            Math.max(signal.contingency.n_total, 1)
          ).toFixed(1)
        )
  const barMax = Math.max(signal.report_count, expected, 1)
  const obsPct = Math.max(6, Math.round((signal.report_count / barMax) * 100))
  const expPct = Math.max(4, Math.round((expected / barMax) * 100))

  const seriousCnt = signal.serious_count ?? Math.round(((signal.seriousness_share_pct ?? 0) / 100) * signal.serious_known_count)
  const nonSeriousCnt = signal.non_serious_count ?? Math.max(0, signal.serious_known_count - seriousCnt)
  const undetCnt = signal.undetermined_count

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="signal-title"
        onClick={(e) => e.stopPropagation()}
        className="safe-top h-full w-full max-w-xl space-y-6 overflow-y-auto bg-white px-5 pt-6 pb-[calc(3rem+env(safe-area-inset-bottom,0px))] shadow-2xl sm:p-8"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <h2 id="signal-title" className="text-2xl font-bold text-slate-900">
              {plain} <span className="font-normal text-slate-700">{hi ? `· ${salt} के साथ` : `with ${salt}`}</span>
            </h2>
            <div className="flex flex-wrap gap-2">
              <span className={`rounded-full px-3 py-0.5 text-sm font-medium ${priority.cls}`}>{priority.label}</span>
              <span className={`rounded-full px-3 py-0.5 text-sm ${status.cls}`}>{status.label}</span>
              {stability && (
                <span className={`rounded-full px-2.5 py-0.5 text-sm ${stability.cls}`}>{stability.label}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Close', 'बंद करें')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* 1. What we are seeing */}
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
          <h3 className="text-base font-semibold text-slate-900">
            {tr('1. What we are seeing', '1. हम क्या देख रहे हैं')}
          </h3>

          {/* Observed vs Expected bar */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5 text-sm">
            <div className="flex items-center justify-between text-slate-700">
              <span>{tr('Observed reports', 'मिली हुई रिपोर्टें')}</span>
              <span className="font-bold text-slate-900 tabular-nums">{num(signal.report_count)}</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-[#0F766E]" style={{ width: `${obsPct}%` }} />
            </div>
            <div className="flex items-center justify-between pt-1 text-slate-700">
              <span>{tr('Expected by chance alone', 'केवल संयोग से अपेक्षित')}</span>
              <span className="font-semibold text-slate-700 tabular-nums">{expected}</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-slate-400" style={{ width: `${expPct}%` }} />
            </div>
          </div>

          {/* Explicit seriousness breakdown */}
          <div className="grid grid-cols-3 gap-2 text-center text-xs sm:text-sm">
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="text-slate-600">{tr('Serious', 'गंभीर')}</div>
              <div className="mt-0.5 text-lg font-bold text-red-800 tabular-nums">{num(seriousCnt)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="text-slate-600">{tr('Non-serious', 'गैर-गंभीर')}</div>
              <div className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{num(nonSeriousCnt)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="text-slate-600">{tr('Unknown', 'अज्ञात')}</div>
              <div className="mt-0.5 text-lg font-bold text-slate-600 tabular-nums">{num(undetCnt)}</div>
            </div>
          </div>

          <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-800">
            <li>
              {hi
                ? `${signal.report_count} लोगों ने ${salt} लेते समय ${plain} की शिकायत की। यह दूसरी दवाएँ लेने वालों के मुकाबले ${howMuchMoreOften(signal.prr)} है।`
                : `${signal.report_count} reports mentioned ${plain.toLowerCase()} with ${salt} — ${howMuchMoreOften(signal.prr)} with other medicines.`}
            </li>
            <li>{status.sentence}</li>
            {signal.top_city && (
              <li>
                {hi
                  ? `सबसे ज़्यादा रिपोर्टें ${signal.top_city} से आईं${signal.enrichment_ratio ? ` (${signal.enrichment_ratio}× अपेक्षित)` : ''}।`
                  : `Most reports came from ${signal.top_city}${signal.enrichment_ratio ? ` (${signal.enrichment_ratio}× expected for city size)` : ''}.`}
              </li>
            )}
          </ul>
        </section>

        {/* 2. Statistical evidence */}
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-base font-semibold text-slate-900">
            {tr('2. Statistical evidence', '2. सांख्यिकीय प्रमाण')}
          </h3>
          {stability && <p className="text-sm text-slate-700">{stability.hint}</p>}

          <dl className="divide-y divide-slate-100">
            <Fact label={tr('Preferred term', 'मानक शब्द (MedDRA)')}>{signal.meddra_pt}</Fact>
            <Fact label="PRR (95% CI)">
              <span className="font-semibold tabular-nums">{signal.prr}×</span>{' '}
              <span className="text-slate-600 tabular-nums">
                ({signal.prr_ci_lower}–{signal.prr_ci_upper})
              </span>
            </Fact>
            <Fact label="ROR (95% CI)">
              <span className="tabular-nums">
                {signal.ror} ({signal.ror_ci_lower}–{signal.ror_ci_upper})
              </span>
            </Fact>
            <Fact label="IC₀₂₅ (Norén approx.)">
              <span className="font-semibold tabular-nums">
                {signal.ic_025 > 0 ? `+${signal.ic_025}` : signal.ic_025}
              </span>
            </Fact>
            {signal.fdr_q_value != null && (
              <Fact label={tr('Pair-level FDR q', 'जोड़ी-स्तर FDR q')}>
                <span className="font-semibold tabular-nums">{formatPOrQ(signal.fdr_q_value)}</span>
                {signal.pairs_tested ? (
                  <span className="text-slate-600">
                    {' '}
                    ({tr(`across ${num(signal.pairs_tested)} pairs`, `${num(signal.pairs_tested)} जोड़ियों में`)})
                  </span>
                ) : null}
              </Fact>
            )}
            <Fact label={tr('Strength', 'मज़बूती')}>{strengthText(signal.statistical_strength)}</Fact>
            <Fact label={tr('Completeness', 'पूर्णता')}>
              {completenessText(signal.clinical_completeness_label)} ({signal.clinical_completeness_pct}%{' '}
              {tr('both', 'दोनों')}
              {signal.onset_known_pct != null && signal.dechallenge_known_pct != null
                ? ` · ${tr('onset', 'शुरुआत')} ${signal.onset_known_pct}%, ${tr('dechallenge', 'रोकने का असर')} ${signal.dechallenge_known_pct}%`
                : ''}
              )
            </Fact>
            {signal.top_city && (
              <Fact label={tr('Geographic test', 'भौगोलिक जाँच')}>
                {signal.top_city}
                {signal.poisson_fdr_p != null &&
                  tr(
                    ` · hypergeometric BH-FDR p=${formatPOrQ(signal.poisson_fdr_p)} (${signal.cities_tested} cities)`,
                    ` · hypergeometric BH-FDR p=${formatPOrQ(signal.poisson_fdr_p)} (${signal.cities_tested} शहर)`
                  )}
              </Fact>
            )}
            <Fact label={tr('Reference status', 'स्रोतों में स्थिति')}>
              {hi ? `${status.label} (${signal.expectedness_status})` : signal.expectedness_status}
            </Fact>
            <Fact label={tr('Priority rule', 'प्राथमिकता का नियम')}>{priorityRuleText(signal)}</Fact>
            <Fact label={tr('Dataset', 'डेटा')}>{cohortLabelText(signal.cohort_label)}</Fact>
          </dl>

          <details className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
            <summary className="cursor-pointer font-medium text-slate-800">
              {tr('Show 2×2 contingency table', '2×2 तालिका देखें')}
            </summary>
            <table className="mt-2.5 w-full border-collapse text-center text-xs tabular-nums sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-1.5 text-left" />
                  <th className="py-1.5">{plain}</th>
                  <th className="py-1.5">{tr('Other reactions', 'अन्य रिएक्शन')}</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-200">
                  <th className="py-1.5 text-left font-medium text-slate-800">{signal.display_salt}</th>
                  <td className="py-1.5 font-bold text-slate-900">a = {num(signal.contingency.a)}</td>
                  <td className="py-1.5 text-slate-700">b = {num(signal.contingency.b)}</td>
                </tr>
                <tr>
                  <th className="py-1.5 text-left font-medium text-slate-800">{tr('Other medicines', 'अन्य दवाएँ')}</th>
                  <td className="py-1.5 text-slate-700">c = {num(signal.contingency.c)}</td>
                  <td className="py-1.5 text-slate-700">d = {num(signal.contingency.d)}</td>
                </tr>
              </tbody>
            </table>
            <p className="mt-1.5 text-xs text-slate-600">
              N = {num(signal.contingency.n_total)} {tr('total reports in active cohort.', 'सक्रिय समूह में कुल रिपोर्टें।')}
            </p>
          </details>
        </section>

        {/* 3. How to interpret */}
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-base font-semibold text-slate-900">
            {tr('3. How to interpret', '3. इसे कैसे समझें')}
          </h3>
          <p className="text-sm text-slate-700">
            {tr(
              `Disproportionality shows that ${plain.toLowerCase()} was reported more often with ${salt} than with other medicines in this dataset. It is a starting point for clinical review — not proof that the medicine caused the reaction. If you take ${salt}, do not stop it because of this page; talk to your doctor.`,
              `Disproportionality यह दिखाती है कि इस डेटा में ${salt} के साथ ${plain} दूसरी दवाओं के मुकाबले ज़्यादा बताया गया। यह डॉक्टर या विशेषज्ञ की जाँच के लिए शुरुआती संकेत है — इस बात का सबूत नहीं कि दवा ही इसकी वजह है। अगर आप ${salt} लेते हैं, तो इस पेज के आधार पर उसे बंद न करें; अपने डॉक्टर से बात करें।`
            )}
          </p>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              {tr('Print', 'प्रिंट करें')}
            </button>
            <button
              type="button"
              onClick={() => downloadJson(`signal-${signal.signal_id}.json`, buildSignalRecord(signal))}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {tr('JSON', 'JSON')}
            </button>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `signal-${signal.signal_id}.csv`,
                  [
                    'Signal_ID',
                    'Medicine',
                    'MedDRA_PT',
                    'Observed',
                    'Expected',
                    'PRR',
                    'PRR_CI_Low',
                    'PRR_CI_High',
                    'ROR',
                    'IC025',
                    'FDR_q',
                    'Stability',
                    'Serious',
                    'Non_Serious',
                    'Unknown',
                    'Label_Status',
                  ],
                  [
                    [
                      signal.signal_id,
                      signal.display_salt,
                      signal.meddra_pt,
                      signal.report_count,
                      expected,
                      signal.prr,
                      signal.prr_ci_lower,
                      signal.prr_ci_upper,
                      signal.ror,
                      signal.ic_025,
                      signal.fdr_q_value ?? '',
                      signal.evidence_stability ?? '',
                      seriousCnt,
                      nonSeriousCnt,
                      undetCnt,
                      signal.expectedness_status,
                    ],
                  ]
                )
              }
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {tr('CSV', 'CSV')}
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
