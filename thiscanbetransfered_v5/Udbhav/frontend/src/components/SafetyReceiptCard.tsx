import React, { useState } from 'react'
import { AlertTriangle, Phone, Printer, RotateCcw, Stethoscope, User } from 'lucide-react'
import { SafetyReceiptResponse, SymptomTriageItem } from '../lib/api'
import {
  ADVICE,
  ROLE_LABEL,
  Tone,
  VERDICT_SCALE,
  conditionName,
  listWords,
  plainSymptom,
  scaleIndex,
  splitLabelWarning,
  verdictExplanation,
  verdictLabel,
} from '../lib/plainLanguage'
import { ProvenanceTable } from './ProvenanceTable'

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
}

const TONE: Record<Tone, { box: string; title: string; text: string; solid: string; soft: string }> = {
  red: { box: 'border-red-300 bg-red-50', title: 'text-red-900', text: 'text-red-900', solid: 'bg-red-600', soft: 'bg-red-100' },
  orange: { box: 'border-orange-300 bg-orange-50', title: 'text-orange-950', text: 'text-orange-950', solid: 'bg-orange-500', soft: 'bg-orange-100' },
  yellow: { box: 'border-amber-300 bg-amber-50', title: 'text-amber-950', text: 'text-amber-950', solid: 'bg-amber-400', soft: 'bg-amber-100' },
  green: { box: 'border-emerald-300 bg-emerald-50', title: 'text-emerald-950', text: 'text-emerald-950', solid: 'bg-emerald-600', soft: 'bg-emerald-100' },
  grey: { box: 'border-slate-300 bg-slate-50', title: 'text-slate-900', text: 'text-slate-800', solid: 'bg-slate-500', soft: 'bg-slate-200' },
}

export const SafetyReceiptCard: React.FC<SafetyReceiptCardProps> = ({
  receipt,
  onReset,
  symptomPhrases = {},
  medicines = [],
  answers,
}) => {
  const [view, setView] = useState<'patient' | 'doctor'>('patient')

  const printDoctorView = () => {
    setView('doctor')
    // Let React render the doctor view before the print dialog opens.
    setTimeout(() => window.print(), 50)
  }

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Report view" className="inline-flex rounded-xl border border-slate-300 bg-white p-1">
          <ViewTab active={view === 'patient'} onClick={() => setView('patient')} icon={<User className="h-5 w-5" />}>
            For me
          </ViewTab>
          <ViewTab active={view === 'doctor'} onClick={() => setView('doctor')} icon={<Stethoscope className="h-5 w-5" />}>
            For the doctor
          </ViewTab>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={printDoctorView}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="h-5 w-5" />
            Print for doctor
          </button>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0F766E] px-4 font-medium text-white hover:bg-[#0D655E] cursor-pointer"
          >
            <RotateCcw className="h-5 w-5" />
            New report
          </button>
        </div>
      </div>

      {view === 'patient' ? (
        <PatientView receipt={receipt} symptomPhrases={symptomPhrases} onShowDoctor={() => setView('doctor')} />
      ) : (
        <DoctorView receipt={receipt} medicines={medicines} symptomPhrases={symptomPhrases} answers={answers} />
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
    className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-4 font-medium transition-colors cursor-pointer ${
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
  for (const t of triage.filter((x) => x.patient_verdict === 'see_doctor' && !x.condition_risk_basis)) {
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
}> = ({ receipt, symptomPhrases, onShowDoctor }) => {
  const advice = ADVICE[receipt.overall_advice ?? (receipt.emergency_triggered ? 'emergency' : 'see_doctor_soon')]
  const tone = TONE[advice.tone]
  const reasons = patientReasons(receipt)
  const medicineNames = receipt.resolved_medicines.map((m) => m.resolved_brand)

  return (
    <div className="space-y-6">
      {/* 1. The answer */}
      <section className={`rounded-2xl border-2 p-6 sm:p-8 ${tone.box}`} aria-live="polite">
        <h1 className={`text-2xl font-bold sm:text-3xl ${tone.title}`}>{advice.title}</h1>
        <p className={`mt-2 text-lg ${tone.text}`}>{advice.action}</p>
        {advice.tone === 'red' && (
          <a
            href="tel:112"
            className="no-print mt-5 inline-flex min-h-14 items-center gap-3 rounded-xl bg-red-700 px-6 text-lg font-semibold text-white hover:bg-red-800"
          >
            <Phone className="h-6 w-6" />
            Call 112
          </a>
        )}
        {reasons.length > 0 && (
          <div className="mt-5">
            <div className={`font-semibold ${tone.title}`}>Why we say this</div>
            <ul className={`mt-2 list-disc space-y-1.5 pl-5 ${tone.text}`}>
              {reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* 2. Past illness warnings */}
      {(receipt.condition_alerts ?? []).map((a) => (
        <section key={a.rule_id} className="rounded-2xl border border-orange-300 bg-white p-6">
          <h2 className="flex items-start gap-3 text-xl font-semibold text-slate-900">
            <AlertTriangle className="mt-1 h-6 w-6 shrink-0 text-orange-600" />
            Because you have had {a.condition_label}
          </h2>
          <p className="mt-2 text-slate-800">{a.why}</p>
          {!a.matched_pts.length && (
            <p className="mt-2 text-slate-800">
              Talk to a doctor before you take more {listWords(a.salts)}.
            </p>
          )}
          {a.go_now_if.length > 0 && (
            <div className="mt-4 rounded-xl bg-red-50 p-4">
              <div className="font-semibold text-red-900">Go to a hospital at once if you notice:</div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-red-900">
                {a.go_now_if.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ))}

      {/* 3. Same ingredient in two medicines */}
      {receipt.duplicate_alerts.map((d) => (
        <section key={d.canonical_salt} className="rounded-2xl border border-amber-300 bg-white p-6">
          <h2 className="flex items-start gap-3 text-xl font-semibold text-slate-900">
            <AlertTriangle className="mt-1 h-6 w-6 shrink-0 text-amber-600" />
            {listWords(d.brands)} contain the same medicine
          </h2>
          <p className="mt-2 text-slate-800">
            Both contain {d.display_name.toLowerCase()}. Taking them together can mean taking too much of it
            {d.combined_single_intake_mg ? ` (about ${d.combined_single_intake_mg} mg in one go)` : ''}. Ask a
            doctor or pharmacist before taking them together.
          </p>
        </section>
      ))}

      {/* 4. Each symptom compared with what is expected */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <h2 className="text-xl font-semibold text-slate-900">Your symptoms compared with what is expected</h2>
        <p className="mt-1 text-slate-700">
          We checked each symptom against the known side effects of {listWords(medicineNames)}.
        </p>
        <div className="mt-6 space-y-8">
          {receipt.symptom_triage.map((item) => (
            <SymptomComparison
              key={item.meddra_pt}
              item={item}
              said={symptomPhrases[item.meddra_pt]}
              medicineNames={medicineNames}
            />
          ))}
        </div>
      </section>

      {/* 5. What to do */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <h2 className="text-xl font-semibold text-slate-900">Good to know</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-slate-800">
          <li>Do not stop a medicine your doctor prescribed without asking them first.</li>
          <li>Keep the medicine strip or box. It helps the doctor see exactly what you took.</li>
          <li>
            Visiting a doctor? Open{' '}
            <button type="button" onClick={onShowDoctor} className="font-medium text-[#0F766E] underline cursor-pointer">
              For the doctor
            </button>{' '}
            and show them the screen, or print it.
          </li>
        </ul>
        <p className="mt-5 border-t border-slate-200 pt-4 text-slate-600">
          Report number {receipt.report_id}. We did not save your name, phone number, or what you typed or said.
          This is not a diagnosis.
        </p>
      </section>
    </div>
  )
}

const SymptomComparison: React.FC<{ item: SymptomTriageItem; said?: string; medicineNames: string[] }> = ({
  item,
  said,
  medicineNames,
}) => {
  const verdict = item.patient_verdict ?? 'unknown'
  const activeIdx = scaleIndex(verdict)
  const activeTone = activeIdx >= 0 ? TONE[VERDICT_SCALE[activeIdx].tone] : TONE.grey
  const name = plainSymptom(item.meddra_pt)
  const showSaid = said && said.toLowerCase() !== name.toLowerCase() && said.toLowerCase() !== item.meddra_pt.toLowerCase()

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold text-slate-900">{name}</h3>
        <span className={`rounded-full px-3 py-1 font-medium ${activeTone.soft} ${activeTone.title}`}>
          {verdictLabel(verdict)}
        </span>
      </div>
      {showSaid && <div className="text-slate-600">You said: “{said}”</div>}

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
          <span>Expected</span>
          <span>Not expected</span>
          <span>Urgent</span>
        </div>
      </div>

      <p className="mt-3 text-slate-800">{verdictExplanation(item, medicineNames)}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Doctor view: compact clinical summary with the medical terms and the evidence behind each line.
// ---------------------------------------------------------------------------

const EXPECTEDNESS: Record<string, string> = {
  listed_on_checked_labels: 'Listed (SIDER 4.1 / US label)',
  not_in_label_present_in_faers: 'Unlisted; reported in FAERS',
  not_found_in_checked_sources: 'Unlisted in checked sources',
  limited_international_reference: 'No SIDER or US label coverage',
  reference_unavailable: 'Reference unavailable',
}
const URGENCY: Record<string, string> = {
  immediate_emergency_care: 'Immediate (emergency)',
  prompt_medical_review: 'Prompt review',
  routine_monitoring: 'Routine',
}
const ADVICE_SHORT: Record<string, string> = {
  emergency: 'Emergency care advised',
  see_doctor_today: 'Same-day review advised',
  see_doctor_soon: 'Review within days advised',
  monitor: 'Monitor',
}
const ONSET: Record<string, string> = {
  within_hours: 'Within hours of dose',
  '1_to_7_days': '1–7 days after starting',
  over_7_days: 'More than 7 days after starting',
  before_drug: 'Before the medicine (pre-existing)',
  unsure: 'Not known',
}
const DECHALLENGE: Record<string, string> = {
  improved_after_stopping: 'Positive (improved after stopping)',
  no_change: 'Negative (no change after stopping)',
  not_stopped: 'Not done (still taking)',
  unsure: 'Not known',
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

  return (
    <article className="print-only-card space-y-6 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
      <header className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Suspected adverse drug reaction: patient-reported summary</h1>
        <p className="mt-1 text-slate-600">
          {receipt.report_id} · reporting week {receipt.coarse_date} · generated by VigilRx (not a diagnosis)
        </p>
      </header>

      {receipt.emergency_triggered && (
        <div className="rounded-xl border border-red-300 bg-red-50 p-4 font-medium text-red-900">
          Red-flag symptom reported; patient was advised to seek emergency care (112).
        </div>
      )}

      <section>
        <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">Patient and history</h2>
        <dl>
          <Row label="Age group">{ageGroup ?? '—'}</Row>
          <Row label="Location">{location ?? '—'}</Row>
          <Row label="Relevant history">
            {receipt.medical_history?.length ? listWords(receipt.medical_history.map(conditionName)) : 'None reported'}
          </Row>
          <Row label="Onset">{onset ? ONSET[onset] ?? onset : '—'}</Row>
          <Row label="Dechallenge">{dechallenge ? DECHALLENGE[dechallenge] ?? dechallenge : '—'}</Row>
          <Row label="Other regular medicines">
            {otherMeds === 'other_meds' ? 'Yes, not all listed' : otherMeds === 'none' ? 'None' : 'Not known'}
          </Row>
          <Row label="Patient-rated intensity">{intensity ?? '—'}</Row>
          <Row label="ER / hospitalisation">
            {receipt.report_serious_outcome === 'yes' ? 'Yes' : receipt.report_serious_outcome === 'no' ? 'No' : 'Not stated'}
          </Row>
          <Row label="Triage outcome">{ADVICE_SHORT[receipt.overall_advice ?? 'monitor']}</Row>
        </dl>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">Medicines</h2>
        <ul className="divide-y divide-slate-100 border-y border-slate-200">
          {receipt.resolved_medicines.map((m) => {
            const ctx = roleFor(m.resolved_brand)
            return (
              <li key={m.resolved_brand} className="py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className="font-semibold text-slate-900">{m.resolved_brand}</span>
                  <span className="text-slate-700">
                    {ctx ? { suspected: 'Suspected', concomitant: 'Concomitant', previous: 'Previous' }[ctx.role] : ''}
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
        <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">Reactions</h2>
        <ul className="divide-y divide-slate-100 border-y border-slate-200">
          {receipt.symptom_triage.map((t) => (
            <li key={t.meddra_pt} className="space-y-1.5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-semibold text-slate-900">
                  {t.meddra_pt}
                  {symptomPhrases[t.meddra_pt] && symptomPhrases[t.meddra_pt].toLowerCase() !== t.meddra_pt.toLowerCase() && (
                    <span className="font-normal text-slate-600"> (“{symptomPhrases[t.meddra_pt]}”)</span>
                  )}
                </span>
                <span className="text-slate-700">Urgency: {URGENCY[t.urgency] ?? t.urgency}</span>
              </div>
              <div className="text-slate-800">
                {EXPECTEDNESS[t.expectedness] ?? t.expectedness}
                {' · '}
                {t.seriousness === 'serious_medical_event' ? 'Serious (screening list)' : 'Seriousness not determined'}
              </div>
              {t.condition_risk_basis && <div className="text-orange-800">{t.condition_risk_basis}</div>}
              {t.label_warning && (
                <div className="text-orange-800">
                  Label warning{t.label_warning_urgent ? ' (act at once)' : ''}: {t.label_warning}
                </div>
              )}
              <ul className="space-y-0.5 text-slate-700">
                {t.comparisons.map((c) => (
                  <li key={c.canonical_salt}>
                    <span className="font-medium text-slate-800">{c.display_salt}:</span>{' '}
                    {c.sider_matched
                      ? `SIDER ${c.sider_label_term ? `listed as “${c.sider_label_term}”, ` : ''}${c.sider_frequency ?? 'listed'}`
                      : c.drug_in_sider
                        ? 'not listed in SIDER 4.1'
                        : 'drug not in SIDER 4.1'}
                    {'; US label: '}
                    {c.openfda_label_status.replace(/_/g, ' ')}
                    {typeof c.openfda_faers_count === 'number' && `; FAERS n=${c.openfda_faers_count.toLocaleString()}`}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      {((receipt.condition_alerts ?? []).length > 0 || receipt.duplicate_alerts.length > 0) && (
        <section>
          <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">Alerts</h2>
          <ul className="list-disc space-y-2 pl-5 text-slate-800">
            {(receipt.condition_alerts ?? []).map((a) => (
              <li key={a.rule_id}>
                <span className="font-medium">
                  {listWords(a.salts)} with history of {a.condition_label}
                </span>
                {a.matched_pts.length > 0 && <> (related reactions reported: {a.matched_pts.join(', ')})</>}. {a.why}
              </li>
            ))}
            {receipt.duplicate_alerts.map((d) => (
              <li key={d.canonical_salt}>{d.message}</li>
            ))}
          </ul>
        </section>
      )}

      {(receipt.overall_advice_reasons ?? []).length > 0 && (
        <section>
          <h2 className="mb-2 text-base font-semibold uppercase tracking-wide text-slate-600">Basis for triage</h2>
          <ul className="list-disc space-y-1 pl-5 text-slate-800">
            {(receipt.overall_advice_reasons ?? []).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      )}

      <details className="no-print group">
        <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold uppercase tracking-wide text-slate-600">
          Sources checked
        </summary>
        <div className="mt-2 overflow-x-auto">
          <ProvenanceTable items={receipt.provenance_summary} />
        </div>
      </details>

      <footer className="border-t border-slate-200 pt-4 text-slate-600">
        Patient-reported record compared against SIDER 4.1 (2015), openFDA drug labels and FAERS counts. Expectedness
        reflects these references only; causality has not been assessed. No name, contact details or free text were
        stored.
      </footer>
    </article>
  )
}
