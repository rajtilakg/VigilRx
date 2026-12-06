import React, { useState } from 'react'
import { AlertTriangle, ArrowRight, BarChart3, Download, Lock, Phone, Printer, RotateCcw, Stethoscope, User } from 'lucide-react'
import { SafetyReceiptResponse, SymptomTriageItem } from '../lib/api'
import {
  ADVICE,
  ROLE_LABEL,
  Tone,
  VERDICT_SCALE,
  ageBandLabel,
  conditionName,
  listWords,
  plainSymptom,
  scaleIndex,
  splitLabelWarning,
  verdictExplanation,
  verdictLabel,
} from '../lib/plainLanguage'
import { ProvenanceTable } from './ProvenanceTable'
import { INTERACTION_SEVERITY, interactionPair } from './InteractionAlerts'
import {
  INTERACTION_SEVERITY_HI,
  Lang,
  PATIENT_TEXT,
  conditionHi,
  listWordsHi,
  patientReasonsHi,
  plainSymptomHi,
  useLang,
  verdictExplanationHi,
} from '../lib/i18n'
import { getLang, tr } from '../lib/lang'
import { buildCaseRecord, downloadJson } from '../lib/caseExport'
import { isNativeApp, nativeShareText } from '../lib/native'
import { buildReceiptShareText } from '../lib/shareText'
import { ShareWhatsAppControl } from './ShareWhatsAppControl'

export interface ReportAnswers {
  age_group: string
  city: string
  state: string
  onset_timing: string
  dechallenge: string
  concurrent_meds_flag: string
}

export interface ReportMedicineContext {
  brand: string
  role: keyof typeof ROLE_LABEL
  dose: string
}

interface SafetyReceiptCardProps {
  receipt: SafetyReceiptResponse
  onReset: () => void
  /** What the person actually typed or said for each symptom, keyed by the standard term. */
  symptomPhrases?: Record<string, string>
  medicines?: ReportMedicineContext[]
  answers?: ReportAnswers
  /** Opens Safety trends on the real (live) reports, where this report is now counted. */
  onViewTrends?: () => void
  /** Custom label for the top-right reset/back button (e.g. "Back to My medicines"). */
  resetLabel?: string
  /** ISO timestamp when re-opening a report saved on this device. */
  savedAt?: string
}

const TONE: Record<Tone, { box: string; title: string; text: string; solid: string; soft: string }> = {
  red: { box: 'border-red-300 border-l-8 border-l-red-600 bg-red-50', title: 'text-red-900', text: 'text-red-900', solid: 'bg-red-600', soft: 'bg-red-100' },
  orange: { box: 'border-orange-300 border-l-8 border-l-orange-600 bg-orange-50', title: 'text-orange-950', text: 'text-orange-950', solid: 'bg-orange-500', soft: 'bg-orange-100' },
  yellow: { box: 'border-amber-300 border-l-8 border-l-amber-500 bg-amber-50', title: 'text-amber-950', text: 'text-amber-950', solid: 'bg-amber-400', soft: 'bg-amber-100' },
  green: { box: 'border-emerald-300 border-l-8 border-l-emerald-600 bg-emerald-50', title: 'text-emerald-950', text: 'text-emerald-950', solid: 'bg-emerald-600', soft: 'bg-emerald-100' },
  grey: { box: 'border-slate-300 bg-slate-50', title: 'text-slate-900', text: 'text-slate-800', solid: 'bg-slate-500', soft: 'bg-slate-200' },
}

export const SafetyReceiptCard: React.FC<SafetyReceiptCardProps> = ({
  receipt,
  onReset,
  symptomPhrases = {},
  medicines = [],
  answers,
  onViewTrends,
  resetLabel,
  savedAt,
}) => {
  const [view, setView] = useState<'patient' | 'doctor'>('patient')
  const lang = useLang()

  const printDoctorView = () => {
    setView('doctor')
    if (isNativeApp()) {
      void nativeShareText(tr('VigilRx summary for doctor', 'डॉक्टर के लिए VigilRx सारांश'), buildReceiptShareText(receipt, lang))
      return
    }
    // Let React render the doctor view before the print dialog opens.
    setTimeout(() => window.print(), 50)
  }

  const savedLabel = savedAt
    ? new Date(savedAt).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : null

  return (
    <div className="space-y-4 sm:space-y-6">
      {savedLabel && (
        <p className="no-print flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700 sm:px-4 sm:py-2.5 sm:text-sm">
          <Lock className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
          <span>
            {tr('Saved on this device', 'इस डिवाइस पर सेव')} · {savedLabel}
          </span>
        </p>
      )}
      <div className="no-print flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div role="tablist" aria-label={tr('Report view', 'रिपोर्ट का रूप')} className="inline-flex rounded-xl border border-slate-300 bg-white p-1">
          <ViewTab active={view === 'patient'} onClick={() => setView('patient')} icon={<User className="h-4 w-4 sm:h-5 sm:w-5" />}>
            {PATIENT_TEXT[lang].forMe}
          </ViewTab>
          <ViewTab active={view === 'doctor'} onClick={() => setView('doctor')} icon={<Stethoscope className="h-4 w-4 sm:h-5 sm:w-5" />}>
            {tr('For the doctor', 'डॉक्टर के लिए')}
          </ViewTab>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={printDoctorView}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer sm:min-h-12 sm:gap-2 sm:px-4 sm:text-base"
          >
            <Printer className="h-4 w-4 sm:h-5 sm:w-5" />
            {tr('Print for doctor', 'डॉक्टर के लिए प्रिंट करें')}
          </button>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0F766E] px-3 text-sm font-medium text-white hover:bg-[#0D655E] cursor-pointer sm:min-h-12 sm:gap-2 sm:px-4 sm:text-base"
          >
            <RotateCcw className="h-4 w-4 sm:h-5 sm:w-5" />
            {resetLabel ?? tr('New report', 'नई रिपोर्ट')}
          </button>
        </div>
      </div>

      {view === 'patient' ? (
        <PatientView
          receipt={receipt}
          symptomPhrases={symptomPhrases}
          onShowDoctor={() => setView('doctor')}
          lang={lang}
        />
      ) : (
        <DoctorView receipt={receipt} medicines={medicines} symptomPhrases={symptomPhrases} answers={answers} />
      )}

      {onViewTrends && (
        <div className="no-print flex flex-col gap-3 rounded-2xl border border-teal-200 bg-teal-50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <p className="flex items-start gap-3 text-teal-950">
            <BarChart3 className="mt-0.5 h-6 w-6 shrink-0 text-teal-700" aria-hidden="true" />
            <span>
              {tr('Your de-identified report', 'आपकी बिना पहचान वाली रिपोर्ट')} (
              <span className="font-mono font-semibold">{receipt.report_id}</span>){' '}
              {tr('is now part of Safety trends.', 'अब सुरक्षा रुझान में शामिल है।')}
            </span>
          </p>
          <button
            type="button"
            onClick={onViewTrends}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-3 text-sm font-semibold text-white hover:bg-[#0D655E] cursor-pointer sm:min-h-12 sm:px-4 sm:text-base"
          >
            {tr('View live reports', 'असली रिपोर्टें देखें')}
            <ArrowRight className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}

const ViewTab: React.FC<{ active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }> = ({
  active,
  onClick,
  icon,
  children,
}) => (
  <button
    type="button"
    role="tab"
    aria-selected={active}
    onClick={onClick}
    className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors cursor-pointer sm:min-h-11 sm:gap-2 sm:px-4 sm:text-base ${
      active ? 'bg-[#0F766E] text-white' : 'text-slate-700 hover:bg-slate-100'
    }`}
  >
    {icon}
    {children}
  </button>
)

// ---------------------------------------------------------------------------
// Patient view: one clear answer first, then why, then each symptom compared with what is expected.
// ---------------------------------------------------------------------------

function patientReasons(receipt: SafetyReceiptResponse): string[] {
  const reasons: string[] = []
  const triage = receipt.symptom_triage
  for (const t of triage.filter((x) => x.patient_verdict === 'emergency')) {
    reasons.push(`${plainSymptom(t.meddra_pt)} can be a sign of a serious reaction.`)
  }
  for (const a of receipt.condition_alerts ?? []) {
    if (a.matched_pts.length) {
      reasons.push(
        `You have had ${a.condition_label}. With ${listWords(a.salts)}, ${listWords(
          a.matched_pts.map((p) => plainSymptom(p).toLowerCase())
        )} can be an early warning sign.`
      )
    } else {
      reasons.push(`${listWords(a.salts)} is usually avoided, or used with care, in people with ${a.condition_label}.`)
    }
  }
  for (const a of receipt.interaction_alerts ?? []) {
    const pair = interactionPair(a).toLowerCase()
    if (a.matched_pts.length) {
      reasons.push(
        `You are taking ${pair} together. ${listWords(
          a.matched_pts.map((p) => plainSymptom(p))
        )} can be a warning sign of this combination.`
      )
    } else if (a.severity === 'avoid_or_urgent_doctor') {
      reasons.push(`Taking ${pair} together is usually avoided.`)
    } else {
      reasons.push(`${interactionPair(a)} should only be taken together with a doctor’s advice.`)
    }
  }
  for (const t of triage.filter(
    (x) => x.patient_verdict === 'see_doctor' && !x.condition_risk_basis && !x.interaction_risk_basis
  )) {
    if (t.label_warning) {
      const w = splitLabelWarning(t.label_warning)
      reasons.push(
        `The label of ${w.medicine.toLowerCase()} says to get medical advice if ${plainSymptom(t.meddra_pt).toLowerCase()} happens.`
      )
    } else {
      reasons.push(`${plainSymptom(t.meddra_pt)} can be serious and should be checked.`)
    }
  }
  const unexpected = triage.filter((x) => x.patient_verdict === 'unexpected')
  if (unexpected.length) {
    reasons.push(
      `${listWords(unexpected.map((t) => plainSymptom(t.meddra_pt)))} ${
        unexpected.length > 1 ? 'are' : 'is'
      } not a usual side effect of these medicines.`
    )
  }
  for (const d of receipt.duplicate_alerts) {
    reasons.push(`${listWords(d.brands)} both contain ${d.display_name.toLowerCase()}, so you may be taking too much of it.`)
  }
  if (receipt.report_serious_outcome === 'yes') reasons.push('You needed hospital or emergency care for this.')
  if (triage.some((t) => t.patient_intensity === 'severe')) reasons.push('You said the problem is severe.')
  return reasons
}

const PatientView: React.FC<{
  receipt: SafetyReceiptResponse
  symptomPhrases: Record<string, string>
  onShowDoctor: () => void
  lang: Lang
}> = ({ receipt, symptomPhrases, onShowDoctor, lang }) => {
  const adviceKey = receipt.overall_advice ?? (receipt.emergency_triggered ? 'emergency' : 'see_doctor_soon')
  const hi = lang === 'hi'
  const advice = ADVICE[adviceKey]
  const tone = TONE[advice.tone]
  const T = PATIENT_TEXT[lang]
  const symptom = (pt: string) => (hi ? plainSymptomHi(pt, plainSymptom(pt)) : plainSymptom(pt))
  const list = hi ? listWordsHi : listWords
  const reasons = hi ? patientReasonsHi(receipt, symptom) : patientReasons(receipt)
  const medicineNames = receipt.resolved_medicines.map((m) => m.resolved_brand)

  return (
    <div className="space-y-4 sm:space-y-6" lang={lang}>
      {/* 1. The answer */}
      <section className={`rounded-2xl border-2 p-4 sm:p-8 ${tone.box}`} aria-live="polite">
        <h1 className={`text-xl font-bold sm:text-3xl ${tone.title}`}>{advice.title}</h1>
        <p className={`mt-2 text-base sm:text-lg ${tone.text}`}>{advice.action}</p>
        {advice.tone === 'red' && (
          <a
            href="tel:112"
            className="no-print mt-4 inline-flex min-h-12 items-center gap-2.5 rounded-xl bg-red-700 px-5 text-base font-semibold text-white hover:bg-red-800 sm:mt-5 sm:min-h-14 sm:gap-3 sm:px-6 sm:text-lg"
          >
            <Phone className="h-5 w-5 sm:h-6 sm:w-6" />
            {T.call112}
          </a>
        )}
        {reasons.length > 0 && (
          <div className="mt-4 sm:mt-5">
            <div className={`font-semibold ${tone.title}`}>{T.why}</div>
            <ul className={`mt-2 list-disc space-y-1.5 pl-5 text-sm sm:text-base ${tone.text}`}>
              {reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        )}
        {hi && <p className={`mt-3 text-sm sm:mt-4 sm:text-base ${tone.text}`}>{T.englishNote}</p>}
      </section>

      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 sm:px-5 sm:py-4">
        <span className="text-sm font-medium text-slate-700">
          {tr('Need to send this summary to family or a doctor?', 'परिवार या डॉक्टर को यह सारांश भेजना है?')}
        </span>
        <ShareWhatsAppControl
          getText={() => buildReceiptShareText(receipt, lang)}
          title={tr('VigilRx safety check', 'VigilRx सुरक्षा जाँच')}
        />
      </div>

      {/* 2. Past illness warnings */}
      {(receipt.condition_alerts ?? []).map((a) => (
        <section key={a.rule_id} className="rounded-2xl border border-orange-300 border-l-8 border-l-orange-600 bg-white p-4 sm:p-8">
          <h2 className="flex items-start gap-2.5 text-lg font-semibold text-slate-900 sm:gap-3 sm:text-xl">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-orange-600 sm:mt-1 sm:h-6 sm:w-6" />
            {T.conditionHeading(hi ? conditionHi(a.condition, a.condition_label) : a.condition_label)}
          </h2>
          <p className="mt-2 text-sm text-slate-800 sm:text-base">{(hi && a.why_hi) || a.why}</p>
          {!a.matched_pts.length && <p className="mt-2 text-sm text-slate-800 sm:text-base">{T.talkBeforeMore(list(a.salts))}</p>}
          {a.go_now_if.length > 0 && (
            <div className="mt-3 rounded-xl bg-red-50 p-3.5 sm:mt-4 sm:p-4">
              <div className="font-semibold text-red-900">{T.goNow}</div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-900 sm:text-base">
                {(hi && a.go_now_if_hi?.length ? a.go_now_if_hi : a.go_now_if).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ))}

      {/* 2b. Medicines that are risky together */}
      {(receipt.interaction_alerts ?? []).map((a) => {
        const sev = INTERACTION_SEVERITY[a.severity]
        return (
          <section
            key={a.rule_id}
            className={`rounded-2xl border border-l-8 bg-white p-4 sm:p-8 ${
              a.severity === 'avoid_or_urgent_doctor' ? 'border-red-300 border-l-red-600' : 'border-orange-300 border-l-orange-600'
            }`}
          >
            <h2 className="flex items-start gap-2.5 text-lg font-semibold text-slate-900 sm:gap-3 sm:text-xl">
              <AlertTriangle className={`mt-0.5 h-5 w-5 shrink-0 sm:mt-1 sm:h-6 sm:w-6 ${sev.icon}`} />
              <span>
                {T.interactionHeading(
                  list(a.brands),
                  hi ? `${listWordsHi(a.salts_a)} और ${listWordsHi(a.salts_b)}` : interactionPair(a).toLowerCase()
                )}
                <span className={`ml-2 inline-block rounded-lg px-2 py-0.5 align-middle text-xs font-medium sm:text-sm ${sev.chip}`}>
                  {hi ? INTERACTION_SEVERITY_HI[a.severity].badge : sev.badge}
                </span>
              </span>
            </h2>
            <p className="mt-2 text-sm text-slate-800 sm:text-base">{(hi && a.why_hi) || a.why}</p>
            <p className="mt-2 text-sm text-slate-800 sm:text-base">{hi ? INTERACTION_SEVERITY_HI[a.severity].advice : sev.advice}</p>
            {a.watch_for.length > 0 && (
              <div className="mt-3 rounded-xl bg-red-50 p-3.5 sm:mt-4 sm:p-4">
                <div className="font-semibold text-red-900">{T.getHelpQuickly}</div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-900 sm:text-base">
                  {(hi && a.watch_for_hi?.length ? a.watch_for_hi : a.watch_for).map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )
      })}

      {/* 3. Same ingredient in two medicines */}
      {receipt.duplicate_alerts.map((d) => (
        <section key={d.canonical_salt} className="rounded-2xl border border-amber-300 border-l-8 border-l-amber-500 bg-white p-4 sm:p-8">
          <h2 className="flex items-start gap-2.5 text-lg font-semibold text-slate-900 sm:gap-3 sm:text-xl">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 sm:mt-1 sm:h-6 sm:w-6" />
            {T.duplicateHeading(list(d.brands))}
          </h2>
          <p className="mt-2 text-sm text-slate-800 sm:text-base">{T.duplicateBody(d.display_name.toLowerCase(), d.combined_single_intake_mg)}</p>
        </section>
      ))}

      {/* 4. Each symptom compared with what is expected */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-8">
        <h2 className="text-lg font-semibold text-slate-900 sm:text-xl">{T.symptomsHeading}</h2>
        <p className="mt-1 text-sm text-slate-700 sm:text-base">{T.symptomsSub(list(medicineNames))}</p>
        <div className="mt-4 space-y-6 sm:mt-6 sm:space-y-8">
          {receipt.symptom_triage.map((item) => (
            <SymptomComparison
              key={item.meddra_pt}
              item={item}
              said={symptomPhrases[item.meddra_pt]}
              medicineNames={medicineNames}
              lang={lang}
            />
          ))}
        </div>
      </section>

      {/* 5. What to do */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-8">
        <h2 className="text-lg font-semibold text-slate-900 sm:text-xl">{T.goodToKnow}</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-slate-800">
          {T.tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
          <li>
            {T.visitingDoctor[0]}{' '}
            <button type="button" onClick={onShowDoctor} className="font-medium text-[#0F766E] underline cursor-pointer">
              {tr('For the doctor', 'डॉक्टर के लिए')}
            </button>{' '}
            {T.visitingDoctor[1]}
          </li>
        </ul>
        <p className="mt-5 border-t border-slate-200 pt-4 text-slate-600">{T.disclaimer(receipt.report_id)}</p>
      </section>
    </div>
  )
}

const SymptomComparison: React.FC<{ item: SymptomTriageItem; said?: string; medicineNames: string[]; lang: Lang }> = ({
  item,
  said,
  medicineNames,
  lang,
}) => {
  const hi = lang === 'hi'
  const T = PATIENT_TEXT[lang]
  const verdict = item.patient_verdict ?? 'unknown'
  const activeIdx = scaleIndex(verdict)
  const activeTone = activeIdx >= 0 ? TONE[VERDICT_SCALE[activeIdx].tone] : TONE.grey
  const english = plainSymptom(item.meddra_pt)
  const name = hi ? plainSymptomHi(item.meddra_pt, english) : english
  const showSaid =
    said && said.toLowerCase() !== english.toLowerCase() && said.toLowerCase() !== item.meddra_pt.toLowerCase()

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold text-slate-900">{name}</h3>
        <span className={`rounded-full px-3 py-1 font-medium ${activeTone.soft} ${activeTone.title}`}>
          {verdictLabel(verdict)}
        </span>
      </div>
      {showSaid && (
        <div className="text-slate-600">
          {T.youSaid}: “{said}”
        </div>
      )}

      {/* Position on the scale from "expected" to "emergency" */}
      <div className="mt-3" aria-hidden={activeIdx < 0}>
        <div className="flex gap-1.5">
          {VERDICT_SCALE.map((s, i) => (
            <div
              key={s.id}
              className={`h-3 flex-1 rounded-full ${i === activeIdx ? TONE[s.tone].solid : 'bg-slate-200'}`}
              title={s.label}
            />
          ))}
        </div>
        <div className="mt-1.5 flex justify-between text-sm text-slate-600">
          <span>{T.scaleEnds[0]}</span>
          <span>{T.scaleEnds[1]}</span>
          <span>{T.scaleEnds[2]}</span>
        </div>
      </div>

      <p className="mt-3 text-slate-800">
        {hi ? verdictExplanationHi(item, medicineNames) : verdictExplanation(item, medicineNames)}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Doctor view: compact clinical summary with the medical terms and the evidence behind each line.
// ---------------------------------------------------------------------------

const EXPECTEDNESS: Record<string, [string, string]> = {
  listed_on_checked_labels: ['Listed (SIDER 4.1 / US label)', 'दर्ज (SIDER 4.1 / US लेबल)'],
  not_in_label_present_in_faers: ['Unlisted; reported in FAERS', 'लेबल में नहीं; FAERS में रिपोर्ट हुआ'],
  not_found_in_checked_sources: ['Unlisted in checked sources', 'जाँचे गए स्रोतों में दर्ज नहीं'],
  limited_international_reference: ['No SIDER or US label coverage', 'SIDER या US लेबल में जानकारी नहीं'],
  reference_unavailable: ['Reference unavailable', 'स्रोत उपलब्ध नहीं'],
}
const URGENCY: Record<string, [string, string]> = {
  immediate_emergency_care: ['Immediate (emergency)', 'तुरंत (इमरजेंसी)'],
  prompt_medical_review: ['Prompt review', 'जल्दी जाँच'],
  routine_monitoring: ['Routine', 'सामान्य निगरानी'],
}
const ADVICE_SHORT: Record<string, [string, string]> = {
  emergency: ['Emergency care advised', 'इमरजेंसी इलाज की सलाह'],
  see_doctor_today: ['Same-day review advised', 'उसी दिन जाँच की सलाह'],
  see_doctor_soon: ['Review within days advised', 'कुछ दिनों में जाँच की सलाह'],
  monitor: ['Monitor', 'निगरानी'],
}
const ONSET: Record<string, [string, string]> = {
  within_hours: ['Within hours of dose', 'खुराक के कुछ घंटों में'],
  '1_to_7_days': ['1–7 days after starting', 'शुरू करने के 1–7 दिन बाद'],
  over_7_days: ['More than 7 days after starting', 'शुरू करने के 7 दिन से ज़्यादा बाद'],
  before_drug: ['Before the medicine (pre-existing)', 'दवा से पहले (पहले से था)'],
  unsure: ['Not known', 'पता नहीं'],
}
const DECHALLENGE: Record<string, [string, string]> = {
  improved_after_stopping: ['Positive (improved after stopping)', 'पॉज़िटिव (रोकने पर सुधार)'],
  no_change: ['Negative (no change after stopping)', 'नेगेटिव (रोकने पर कोई बदलाव नहीं)'],
  not_stopped: ['Not done (still taking)', 'नहीं किया (दवा अभी जारी)'],
  unsure: ['Not known', 'पता नहीं'],
}
const LABEL_STATUS: Record<string, [string, string]> = {
  matched: ['matched', 'मिला'],
  not_found_by_matcher: ['not found by matcher', 'नहीं मिला'],
  unavailable: ['unavailable', 'उपलब्ध नहीं'],
  non_us_drug: ['non-US drug', 'US की दवा नहीं'],
}
const INTENSITY: Record<string, [string, string]> = {
  mild: ['Mild', 'हल्की'],
  moderate: ['Moderate', 'मध्यम'],
  severe: ['Severe', 'गंभीर'],
}
/** The text for a code in the chosen language, or the code itself. */
const pick = (map: Record<string, [string, string]>, key: string | undefined | null) => {
  const w = key ? map[key] : undefined
  return w ? tr(w[0], w[1]) : key ?? '—'
}

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[minmax(7.5rem,38%)_1fr] gap-3 border-b border-slate-100 py-2 last:border-b-0 sm:grid-cols-[12rem_1fr]">
    <dt className="text-slate-600">{label}</dt>
    <dd className="text-slate-900">{children}</dd>
  </div>
)

const DoctorView: React.FC<{
  receipt: SafetyReceiptResponse
  medicines: ReportMedicineContext[]
  symptomPhrases: Record<string, string>
  answers?: ReportAnswers
}> = ({ receipt, medicines, symptomPhrases, answers }) => {
  const first = receipt.symptom_triage[0]
  const intensity = first?.patient_intensity
  const ageGroup = answers?.age_group
  const location = answers ? `${answers.city}, ${answers.state}` : undefined
  const onset = answers?.onset_timing
  const dechallenge = answers?.dechallenge
  const otherMeds = answers?.concurrent_meds_flag
  const roleFor = (brand: string) =>
    medicines.find((m) => m.brand.toLowerCase() === brand.toLowerCase())

  const exportCase = () =>
    downloadJson(
      `${receipt.report_id}.json`,
      buildCaseRecord(receipt, {
        age_group: answers?.age_group,
        district: answers?.city,
        state: answers?.state,
        onset_timing: answers?.onset_timing,
        dechallenge: answers?.dechallenge,
        concurrent_meds_flag: answers?.concurrent_meds_flag,
        roles: Object.fromEntries(medicines.map((m) => [m.brand.toLowerCase(), m.role])),
      })
    )

  return (
    <article className="print-only-card space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:space-y-6 sm:p-8">
      <header className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-slate-900">
            {tr(
              'Suspected adverse drug reaction: patient-reported summary',
              'दवा के संदिग्ध दुष्प्रभाव (ADR): मरीज़ की बताई जानकारी का सारांश'
            )}
          </h1>
          <p className="mt-1 text-slate-600">
            {receipt.report_id} · {tr('reporting week', 'रिपोर्ट का हफ़्ता')} {receipt.coarse_date} ·{' '}
            {tr('generated by VigilRx (not a diagnosis)', 'VigilRx से बना (निदान नहीं)')}
          </p>
        </div>
        <button
          type="button"
          onClick={exportCase}
          title={tr(
            'De-identified case record (PvPI-ready fields). No name, contact details or free text.',
            'बिना पहचान वाला केस रिकॉर्ड (PvPI के लायक फ़ील्ड)। नाम, संपर्क या लिखा हुआ टेक्स्ट नहीं।'
          )}
          className="no-print inline-flex min-h-10 shrink-0 items-center gap-1.5 self-start rounded-xl border-2 border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer sm:min-h-12 sm:gap-2 sm:px-4 sm:text-base"
        >
          <Download className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          {tr('Download JSON', 'JSON डाउनलोड करें')}
        </button>
      </header>

      {receipt.emergency_triggered && (
        <div className="rounded-xl border border-red-300 border-l-8 border-l-red-600 bg-red-50 p-4 font-medium text-red-900">
          {tr(
            'Red-flag symptom reported; patient was advised to seek emergency care (112).',
            'ख़तरे का लक्षण बताया गया; मरीज़ को इमरजेंसी इलाज (112) की सलाह दी गई।'
          )}
        </div>
      )}

      <section>
        <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">{tr('Patient and history', 'मरीज़ और पुरानी बीमारियाँ')}</h2>
        <dl>
          <Row label={tr('Age group', 'उम्र')}>{ageGroup ? ageBandLabel(ageGroup) : '—'}</Row>
          <Row label={tr('Location', 'जगह')}>{location ?? '—'}</Row>
          <Row label={tr('Relevant history', 'पुरानी बीमारियाँ')}>
            {receipt.medical_history?.length
              ? listWords(receipt.medical_history.map(conditionName))
              : tr('None reported', 'कोई नहीं बताई')}
          </Row>
          <Row label={tr('Onset', 'शुरुआत')}>{onset ? pick(ONSET, onset) : '—'}</Row>
          <Row label={tr('Dechallenge', 'दवा रोकने पर (dechallenge)')}>{dechallenge ? pick(DECHALLENGE, dechallenge) : '—'}</Row>
          <Row label={tr('Other regular medicines', 'दूसरी नियमित दवाएँ')}>
            {otherMeds === 'other_meds'
              ? tr('Yes, not all listed', 'हाँ, सब सूची में नहीं')
              : otherMeds === 'none'
                ? tr('None', 'कोई नहीं')
                : tr('Not known', 'पता नहीं')}
          </Row>
          <Row label={tr('Patient-rated intensity', 'मरीज़ के हिसाब से तीव्रता')}>{intensity ? pick(INTENSITY, intensity) : '—'}</Row>
          <Row label={tr('ER / hospitalisation', 'इमरजेंसी / अस्पताल में भर्ती')}>
            {receipt.report_serious_outcome === 'yes'
              ? tr('Yes', 'हाँ')
              : receipt.report_serious_outcome === 'no'
                ? tr('No', 'नहीं')
                : tr('Not stated', 'नहीं बताया')}
          </Row>
          <Row label={tr('Triage outcome', 'ट्राइएज का नतीजा')}>{pick(ADVICE_SHORT, receipt.overall_advice ?? 'monitor')}</Row>
        </dl>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">{tr('Medicines', 'दवाएँ')}</h2>
        <ul className="divide-y divide-slate-100 border-y border-slate-200">
          {receipt.resolved_medicines.map((m) => {
            const ctx = roleFor(m.resolved_brand)
            return (
              <li key={m.resolved_brand} className="py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className="font-semibold text-slate-900">{m.resolved_brand}</span>
                  <span className="text-slate-700">
                    {ctx
                      ? {
                          suspected: tr('Suspected', 'संदिग्ध'),
                          concomitant: tr('Concomitant', 'साथ में ली गई'),
                          previous: tr('Previous', 'पहले ली गई'),
                        }[ctx.role]
                      : ''}
                    {ctx?.dose ? ` · ${ctx.dose}` : ''}
                  </span>
                </div>
                <div className="text-slate-800">
                  {m.salts
                    .map(
                      (s) =>
                        `${s.display_name}${s.strength ? ` ${s.strength}` : ''}${
                          s.usan_name && s.usan_name.toLowerCase() !== s.canonical_inn.toLowerCase()
                            ? ` (USAN: ${s.usan_name})`
                            : ''
                        }`
                    )
                    .join(' + ')}
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">{tr('Reactions', 'रिएक्शन')}</h2>
        <ul className="divide-y divide-slate-100 border-y border-slate-200">
          {receipt.symptom_triage.map((t) => (
            <li key={t.meddra_pt} className="space-y-1.5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-semibold text-slate-900">
                  {t.meddra_pt}
                  {getLang() === 'hi' && plainSymptom(t.meddra_pt) !== t.meddra_pt && (
                    <span className="font-normal text-slate-700"> · {plainSymptom(t.meddra_pt)}</span>
                  )}
                  {symptomPhrases[t.meddra_pt] && symptomPhrases[t.meddra_pt].toLowerCase() !== t.meddra_pt.toLowerCase() && (
                    <span className="font-normal text-slate-600"> (“{symptomPhrases[t.meddra_pt]}”)</span>
                  )}
                </span>
                <span className="text-slate-700">
                  {tr('Urgency', 'तात्कालिकता')}: {pick(URGENCY, t.urgency)}
                </span>
              </div>
              <div className="text-slate-800">
                {pick(EXPECTEDNESS, t.expectedness)}
                {' · '}
                {t.seriousness === 'serious_medical_event'
                  ? tr('Serious (screening list)', 'गंभीर (जाँच सूची के अनुसार)')
                  : tr('Seriousness not determined', 'गंभीरता तय नहीं')}
              </div>
              {t.condition_risk_basis && (
                <div className="text-orange-800">{tr(t.condition_risk_basis, t.condition_risk_basis_hi || t.condition_risk_basis)}</div>
              )}
              {t.interaction_risk_basis && (
                <div className="text-orange-800">
                  {tr(t.interaction_risk_basis, t.interaction_risk_basis_hi || t.interaction_risk_basis)}
                </div>
              )}
              {t.label_warning && (
                <div className="text-orange-800">
                  {tr('Label warning', 'लेबल की चेतावनी')}
                  {t.label_warning_urgent ? tr(' (act at once)', ' (तुरंत कदम उठाएँ)') : ''}
                  {getLang() === 'hi' ? ' (अंग्रेज़ी लेबल से उद्धरण)' : ''}: <span lang="en">{t.label_warning}</span>
                </div>
              )}
              <ul className="space-y-0.5 text-slate-700">
                {t.comparisons.map((c) => (
                  <li key={c.canonical_salt}>
                    <span className="font-medium text-slate-800">{c.display_salt}:</span>{' '}
                    {c.sider_matched
                      ? tr(
                          `SIDER ${c.sider_label_term ? `listed as “${c.sider_label_term}”, ` : ''}${c.sider_frequency ?? 'listed'}`,
                          `SIDER में ${c.sider_label_term ? `“${c.sider_label_term}” नाम से ` : ''}दर्ज${c.sider_frequency ? ` (${c.sider_frequency})` : ''}`
                        )
                      : c.drug_in_sider
                        ? tr('not listed in SIDER 4.1', 'SIDER 4.1 में दर्ज नहीं')
                        : tr('drug not in SIDER 4.1', 'दवा SIDER 4.1 में नहीं')}
                    {tr('; US label: ', '; US लेबल: ')}
                    {pick(LABEL_STATUS, c.openfda_label_status)}
                    {typeof c.openfda_faers_count === 'number' && `; FAERS n=${c.openfda_faers_count.toLocaleString()}`}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      {((receipt.condition_alerts ?? []).length > 0 ||
        receipt.duplicate_alerts.length > 0 ||
        (receipt.interaction_alerts ?? []).length > 0) && (
        <section>
          <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">{tr('Alerts', 'चेतावनियाँ')}</h2>
          <ul className="list-disc space-y-2 pl-5 text-slate-800">
            {(receipt.interaction_alerts ?? []).map((a) => (
              <li key={a.rule_id}>
                <span className="font-medium">
                  {tr('Drug interaction', 'दवाओं का आपसी असर')} ({INTERACTION_SEVERITY[a.severity].doctor}):{' '}
                  {a.salts_a.join('/')} + {a.salts_b.join('/')}
                </span>{' '}
                [{a.brands.join(' + ')}]
                {a.matched_pts.length > 0 && (
                  <>
                    {' '}
                    ({tr('related reactions reported', 'जुड़े रिएक्शन बताए गए')}: {a.matched_pts.join(', ')})
                  </>
                )}
                .{' '}
                {tr(a.clinical_note, a.clinical_note_hi || a.clinical_note)}
              </li>
            ))}
            {(receipt.condition_alerts ?? []).map((a) => (
              <li key={a.rule_id}>
                <span className="font-medium">
                  {tr(
                    `${listWords(a.salts)} with history of ${a.condition_label}`,
                    `${listWords(a.salts)}, ${a.condition_label_hi || conditionName(a.condition)} के इतिहास के साथ`
                  )}
                </span>
                {a.matched_pts.length > 0 && (
                  <>
                    {' '}
                    ({tr('related reactions reported', 'जुड़े रिएक्शन बताए गए')}: {a.matched_pts.join(', ')})
                  </>
                )}
                . {tr(a.why, a.why_hi || a.why)}
              </li>
            ))}
            {receipt.duplicate_alerts.map((d) => (
              <li key={d.canonical_salt}>
                {tr(
                  d.message,
                  `एक ही सामग्री दो बार: ${d.brands.join(', ')} में ${d.display_name} है${
                    d.combined_single_intake_mg ? ` (एक बार में कुल लगभग ${d.combined_single_intake_mg} mg)` : ''
                  }। कई उत्पादों से रोज़ की कुल खुराक बढ़ सकती है; कुल रोज़ाना मात्रा, समय और खुराक की सीमा डॉक्टर या फ़ार्मासिस्ट से जाँचें।`
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(receipt.overall_advice_reasons ?? []).length > 0 && (
        <section>
          <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">{tr('Basis for triage', 'ट्राइएज का आधार')}</h2>
          <ul className="list-disc space-y-1 pl-5 text-slate-800">
            {(getLang() === 'hi' && receipt.overall_advice_reasons_hi?.length
              ? receipt.overall_advice_reasons_hi
              : receipt.overall_advice_reasons ?? []
            ).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      )}

      <details className="no-print group">
        <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold uppercase tracking-wide text-slate-600">
          {tr('Sources checked', 'जाँचे गए स्रोत')}
        </summary>
        <div className="mt-2 overflow-x-auto">
          <ProvenanceTable items={receipt.provenance_summary} />
        </div>
      </details>

      <footer className="border-t border-slate-200 pt-4 text-slate-600">
        {tr(
          'Patient-reported record compared against SIDER 4.1 (2015), openFDA drug labels and FAERS counts. Expectedness reflects these references only; causality has not been assessed. No name, contact details or free text were stored.',
          'मरीज़ की बताई जानकारी को SIDER 4.1 (2015), openFDA दवा लेबल और FAERS गिनती से मिलाया गया। "उम्मीद के मुताबिक" सिर्फ़ इन्हीं स्रोतों पर आधारित है; कारण (causality) का आकलन नहीं हुआ। नाम, संपर्क या लिखा हुआ टेक्स्ट सेव नहीं किया गया।'
        )}
      </footer>
    </article>
  )
}
