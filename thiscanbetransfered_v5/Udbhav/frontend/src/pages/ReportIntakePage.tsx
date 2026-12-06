import React, { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Keyboard, ListChecks, Phone, Plus, X, Sparkles } from 'lucide-react'
import {
  api,
  ConditionCode,
  ConditionRiskAlert,
  DuplicateIngredientAlert,
  SafetyReceiptResponse,
  SymptomCandidate,
} from '../lib/api'
import { BrandAutocomplete, SelectedMedicineEntry } from '../components/BrandAutocomplete'
import { FollowUpCard, FollowUpState } from '../components/FollowUpCard'
import { SafetyReceiptCard } from '../components/SafetyReceiptCard'
import { VoiceRecorderButton } from '../components/VoiceRecorderButton'
import { listWords, plainSymptom } from '../lib/plainLanguage'

const EXAMPLES = [
  {
    label: 'Two fever medicines together',
    text: 'I took Dolo 650 and Combiflam together yesterday for fever and body pain, now having severe stomach acidity and nausea.',
  },
  {
    label: 'Past ulcer and a painkiller',
    text: 'I had a stomach ulcer two years ago. I took Brufen 400 yesterday for back pain and now I have stomach burning.',
  },
  {
    label: 'In Hinglish',
    text: 'Maine Pan-D aur Azithral 500 liya tha, ab muh mein ajeeb metallic taste aur chakkar aa raha hai.',
  },
  {
    label: 'Swelling and breathing trouble',
    text: 'Took Augmentin 625 two hours ago, now having lip swelling and difficulty breathing.',
  },
]

const EMPTY_FOLLOW_UP: FollowUpState = {
  onset_timing: '1_to_7_days',
  dechallenge: 'not_stopped',
  concurrent_meds_flag: 'none',
  patient_intensity: 'moderate',
  serious_outcome_status: 'unknown',
  age_group: '',
  city: '',
  state: '',
  medical_history: [],
}

const card = 'rounded-2xl border border-slate-200 bg-white p-6 sm:p-8'

export const ReportIntakePage: React.FC<{ prefillMedicine?: string | null; onPrefillUsed?: () => void }> = ({
  prefillMedicine,
  onPrefillUsed,
}) => {
  const [entryMode, setEntryMode] = useState<'type' | 'lists'>('type')
  const [narrative, setNarrative] = useState('')
  const [usedOutsideAi, setUsedOutsideAi] = useState<boolean | null>(null)
  const [extracting, setExtracting] = useState(false)

  const [medicines, setMedicines] = useState<SelectedMedicineEntry[]>([])
  const [symptoms, setSymptoms] = useState<SymptomCandidate[]>([])
  const [symptomQuery, setSymptomQuery] = useState('')
  const [symptomSuggestions, setSymptomSuggestions] = useState<string[]>([])

  // Two independent emergency channels. The precheck only sees standard symptom terms, so it must
  // never clear a red flag raised from the typed text itself; the banner shows if EITHER is set.
  const [ptEmergencyTriggered, setEmergencyTriggered] = useState(false)
  const [textEmergencyTriggered, setTextEmergencyTriggered] = useState(false)
  const emergencyTriggered = ptEmergencyTriggered || textEmergencyTriggered
  const [duplicateAlerts, setDuplicateAlerts] = useState<DuplicateIngredientAlert[]>([])
  const [conditionAlerts, setConditionAlerts] = useState<ConditionRiskAlert[]>([])

  const [followUp, setFollowUp] = useState<FollowUpState>(EMPTY_FOLLOW_UP)
  const [historyHints, setHistoryHints] = useState<ConditionCode[]>([])
  const [extractionMode, setExtractionMode] = useState<string | null>(null)

  const [unmatched, setUnmatched] = useState<{ raw_phrase: string; suggestions: string[] }[]>([])
  const [aiReader, setAiReader] = useState(false)
  const [recording, setRecording] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const voiceBaseRef = useRef('')
  const [symptomHint, setSymptomHint] = useState<string | null>(null)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<SafetyReceiptResponse | null>(null)

  useEffect(() => {
    if (!prefillMedicine) return
    onPrefillUsed?.()
    api
      .resolveDrug(prefillMedicine)
      .then((identity) => {
        if (identity.identity_confidence === 'unresolved' || !identity.salts.length) return
        setMedicines((prev) =>
          prev.some((m) => m.identity.resolved_brand === identity.resolved_brand)
            ? prev
            : [
                ...prev,
                {
                  brand_input: prefillMedicine,
                  dose_text: identity.salts.map((s) => s.strength).filter(Boolean).join(' + '),
                  identity,
                  confirmed_by_user: true,
                  medicine_role: 'suspected',
                },
              ]
        )
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillMedicine])

  useEffect(() => {
    api
      .getCapabilities()
      .then((c) => setAiReader(c.ai_reader))
      .catch(() => setAiReader(false))
  }, [])

  useEffect(() => {
    const q = symptomQuery.trim()
    const timer = setTimeout(async () => {
      try {
        setSymptomSuggestions(await api.searchSymptoms(q))
      } catch {
        setSymptomSuggestions([])
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [symptomQuery])

  // Re-run the same-ingredient, emergency and past-illness checks whenever the answers change.
  useEffect(() => {
    const medNames = medicines
      .filter((m) => m.medicine_role !== 'previous')
      .map((m) => m.identity.resolved_brand || m.brand_input)
    const pts = symptoms.map((s) => s.meddra_pt)
    if (!medNames.length && !pts.length) {
      setDuplicateAlerts([])
      setConditionAlerts([])
      setEmergencyTriggered(false)
      return
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.precheckSafety(medNames, pts, followUp.medical_history)
        setDuplicateAlerts(res.duplicate_alerts)
        setConditionAlerts(res.condition_alerts ?? [])
        setEmergencyTriggered(res.emergency_triggered)
      } catch {
        // ignore transient errors while typing
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [medicines, symptoms, followUp.medical_history])

  const applyExtraction = (res: Awaited<ReturnType<typeof api.extractText>>) => {
    setUsedOutsideAi(res.third_party_ai_used)
    setExtractionMode(res.mode_used)
    setMedicines(
      res.resolved_medicines.map((rm, idx) => ({
        brand_input: res.medicines[idx]?.brand_or_name || rm.query,
        dose_text: res.medicines[idx]?.dose_text || rm.salts.map((s) => s.strength).filter(Boolean).join(' + '),
        identity: rm,
        confirmed_by_user: !rm.needs_confirmation,
        medicine_role: res.medicines[idx]?.role || 'suspected',
      }))
    )
    setSymptoms(res.symptoms)
    setUnmatched(res.unmatched_symptoms ?? [])
    setNotice(
      res.ai_failed
        ? 'The smart reader is busy right now, so we used a simpler one. Please check everything below carefully.'
        : null
    )
    // Sticky for this text: only a new extraction or a form reset clears it.
    setTextEmergencyTriggered(res.emergency_triggered)
    setDuplicateAlerts(res.duplicate_alerts)

    const hints = res.medical_history_hints ?? []
    setHistoryHints(hints)
    setFollowUp((prev) => ({
      ...prev,
      // Pre-tick illnesses the person mentioned; they can untick them in question 6.
      medical_history: Array.from(new Set([...prev.medical_history, ...hints])),
      onset_timing:
        res.onset_hint && ['within_hours', '1_to_7_days', 'over_7_days', 'before_drug', 'unsure'].includes(res.onset_hint)
          ? (res.onset_hint as FollowUpState['onset_timing'])
          : prev.onset_timing,
      patient_intensity:
        res.intensity_hint && ['mild', 'moderate', 'severe'].includes(res.intensity_hint)
          ? (res.intensity_hint as FollowUpState['patient_intensity'])
          : prev.patient_intensity,
      // Answers the person already gave in their own words; all of them stay editable below.
      dechallenge:
        res.dechallenge_hint && ['improved_after_stopping', 'no_change', 'not_stopped', 'unsure'].includes(res.dechallenge_hint)
          ? (res.dechallenge_hint as FollowUpState['dechallenge'])
          : prev.dechallenge,
      serious_outcome_status:
        res.serious_outcome_hint === 'yes' || res.serious_outcome_hint === 'no'
          ? res.serious_outcome_hint
          : prev.serious_outcome_status,
      concurrent_meds_flag:
        res.concurrent_meds_hint === 'none' || res.concurrent_meds_hint === 'other_meds'
          ? res.concurrent_meds_hint
          : prev.concurrent_meds_flag,
      age_group:
        res.age_group_hint && ['0-12', '13-25', '26-45', '46-64', '65+'].includes(res.age_group_hint)
          ? (res.age_group_hint as FollowUpState['age_group'])
          : prev.age_group,
      city: prev.city || res.city_hint || '',
      state: prev.state || res.state_hint || '',
    }))
  }

  const handleExtractText = async (textToParse?: string) => {
    const src = (textToParse ?? narrative).trim()
    if (!src) return
    setExtracting(true)
    setError(null)
    try {
      applyExtraction(await api.extractText(src))
    } catch (err: any) {
      setError(err?.message || 'Something went wrong. Please try again, or pick from the lists instead.')
    } finally {
      setExtracting(false)
    }
  }

  // Voice: words appear in the box while the person speaks (browser speech recognition). When they
  // stop, the recording goes to the AI reader for a cleaner transcript, which replaces the live text.
  const joinText = (base: string, extra: string) => [base.trim(), extra.trim()].filter(Boolean).join(' ')

  const handleRecordingChange = (on: boolean) => {
    if (on) voiceBaseRef.current = narrative
    setRecording(on)
  }

  const handleVoiceFinished = async (blob: Blob | null, liveText: string) => {
    const base = voiceBaseRef.current
    if (!blob) {
      if (liveText.trim()) handleExtractText(joinText(base, liveText))
      else setError('We did not hear anything. Please try again, closer to the phone, or type instead.')
      return
    }
    setExtracting(true)
    setError(null)
    try {
      const res = await api.extractAudio(blob)
      const heard = res.transcript?.trim() || liveText.trim()
      if (!heard) {
        setError('We could not make out the recording. Please try again, or type instead.')
        return
      }
      setNarrative(joinText(base, heard))
      const audioUseful = Boolean(res.transcript?.trim()) && (res.medicines.length > 0 || res.symptoms.length > 0)
      if (audioUseful && !base.trim()) {
        applyExtraction(res)
      } else {
        // Recording gave nothing usable, or there was typed text before it: read the whole text.
        applyExtraction(await api.extractText(joinText(base, heard)))
      }
    } catch (err: any) {
      if (liveText.trim()) {
        setExtracting(false)
        await handleExtractText(joinText(base, liveText))
        return
      }
      setError(err?.message || 'We could not understand the recording. Please type instead.')
    } finally {
      setExtracting(false)
    }
  }

  // Only terms from the list can be added; free text that matches nothing gets a hint instead.
  const addSymptom = (pt: string | undefined, rawPhrase?: string) => {
    const clean = (pt || '').trim()
    if (!clean) {
      setSymptomHint('We could not find that. Try other simple words, like “stomach pain” or “itching”.')
      return
    }
    setSymptomHint(null)
    if (symptoms.some((s) => s.meddra_pt.toLowerCase() === clean.toLowerCase())) {
      setSymptomQuery('')
      return
    }
    setSymptoms((prev) => [
      ...prev,
      {
        raw_phrase: rawPhrase || clean,
        meddra_pt: clean,
        confidence: 1.0,
        match_method: 'manual_selection',
        alternatives: [],
      },
    ])
    setSymptomQuery('')
  }

  const needsMedicineCheck = medicines.some(
    (m) =>
      m.identity.identity_confidence === 'unresolved' ||
      m.identity.salts.length === 0 ||
      (m.identity.needs_confirmation && !m.confirmed_by_user)
  )

  const stillNeeded: string[] = []
  if (!medicines.length) stillNeeded.push('add a medicine')
  if (needsMedicineCheck) stillNeeded.push('check the medicine marked in orange')
  if (!symptoms.length) stillNeeded.push('add what you are feeling')
  if (unmatched.length) stillNeeded.push('choose a match for the words marked “not understood”')
  if (!followUp.age_group) stillNeeded.push('choose an age group')
  if (!followUp.state) stillNeeded.push('choose your state')
  if (!followUp.city) stillNeeded.push('choose your town')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (stillNeeded.length) {
      setError(`Before checking, please ${listWords(stillNeeded)}.`)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await api.submitReport({
        medicines: medicines.map((m) => ({
          brand_input: m.brand_input,
          dose_text: m.dose_text || null,
          confirmed_resolved_brand: m.identity.resolved_brand,
          confirmed_by_user: m.confirmed_by_user,
          medicine_role: m.medicine_role,
        })),
        symptoms: symptoms.map((s) => ({ meddra_pt: s.meddra_pt, raw_phrase: s.raw_phrase })),
        age_group: followUp.age_group,
        city: followUp.city.trim(),
        state: followUp.state.trim(),
        onset_timing: followUp.onset_timing,
        dechallenge: followUp.dechallenge,
        concurrent_meds_flag: followUp.concurrent_meds_flag,
        patient_intensity: followUp.patient_intensity,
        serious_outcome_status: followUp.serious_outcome_status,
        medical_history: followUp.medical_history,
        intake_mode:
          entryMode === 'lists' ? 'manual' : extractionMode?.startsWith('gemini_audio:') ? 'ai_voice' : 'ai_text',
      })
      setReceipt(res)
      window.scrollTo({ top: 0 })
    } catch (err: any) {
      setError(err?.message || 'We could not check this right now. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const resetForm = () => {
    setReceipt(null)
    setNarrative('')
    setMedicines([])
    setSymptoms([])
    setUnmatched([])
    setNotice(null)
    setSymptomHint(null)
    setEmergencyTriggered(false)
    setTextEmergencyTriggered(false)
    setDuplicateAlerts([])
    setConditionAlerts([])
    setUsedOutsideAi(null)
    setExtractionMode(null)
    setHistoryHints([])
    setFollowUp(EMPTY_FOLLOW_UP)
    setError(null)
  }

  if (receipt) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <SafetyReceiptCard
          receipt={receipt}
          onReset={resetForm}
          symptomPhrases={Object.fromEntries(symptoms.map((s) => [s.meddra_pt, s.raw_phrase]))}
          medicines={medicines.map((m) => ({
            brand: m.identity.resolved_brand,
            role: m.medicine_role,
            dose: m.dose_text,
          }))}
          answers={followUp}
        />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-8 sm:px-6 sm:py-10">
      <div className="space-y-3">
        <h1 className="text-3xl font-bold text-slate-900">Report a problem with a medicine</h1>
        <p className="text-lg text-slate-700">
          Tell us which medicine you took and what you are feeling. We will tell you if it is a known side effect
          and whether you should see a doctor.
        </p>
      </div>

      {emergencyTriggered && (
        <div className="rounded-2xl border-2 border-red-400 bg-red-50 p-6" role="alert">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-1 h-7 w-7 shrink-0 text-red-700" />
            <div>
              <h2 className="text-2xl font-bold text-red-900">Get medical help now</h2>
              <p className="mt-1 text-lg text-red-900">
                What you described can be a sign of a serious reaction. Call 112 or go to the nearest hospital. Do
                not wait to finish this form.
              </p>
              <a
                href="tel:112"
                className="mt-4 inline-flex min-h-14 items-center gap-3 rounded-xl bg-red-700 px-6 text-lg font-semibold text-white hover:bg-red-800"
              >
                <Phone className="h-6 w-6" />
                Call 112
              </a>
            </div>
          </div>
        </div>
      )}

      {/* How do you want to tell us? */}
      <div className="space-y-2">
        <div className="text-lg font-semibold text-slate-900">How would you like to tell us?</div>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup">
          {(
            [
              { id: 'type', icon: <Keyboard className="h-6 w-6" />, title: 'Type or speak', sub: 'In English or Hindi' },
              { id: 'lists', icon: <ListChecks className="h-6 w-6" />, title: 'Pick from lists', sub: 'Search and choose' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={entryMode === m.id}
              onClick={() => setEntryMode(m.id)}
              className={`flex min-h-16 items-center gap-3 rounded-2xl border-2 px-5 py-3 text-left cursor-pointer ${
                entryMode === m.id
                  ? 'border-[#0F766E] bg-teal-50 text-[#0B5E58]'
                  : 'border-slate-300 bg-white text-slate-800 hover:border-slate-400'
              }`}
            >
              {m.icon}
              <span>
                <span className="block text-lg font-semibold">{m.title}</span>
                <span className="block text-slate-600">{m.sub}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="text-slate-600">
          {entryMode === 'lists'
            ? 'Nothing you enter is sent to any outside service.'
            : aiReader
              ? 'What you type or say is sent to Google’s Gemini service only to find the medicines and symptoms. It is not saved.'
              : 'What you type is read on our server only to find the medicines and symptoms. It is not saved.'}
        </p>
      </div>

      {entryMode === 'type' && (
        <section className={`${card} space-y-5`}>
          <label className="block">
            <span className="text-xl font-semibold text-slate-900">Describe what happened</span>
            <span className="mt-1 block text-slate-600">
              Name the medicine and how you feel. Please do not write your name or phone number.
            </span>
            <textarea
              rows={5}
              value={narrative}
              readOnly={recording}
              aria-live={recording ? 'polite' : undefined}
              onChange={(e) => setNarrative(e.target.value)}
              placeholder={
                recording ? 'Start speaking…' : 'For example: Maine kal Dolo 650 li thi, ab chakkar aa raha hai'
              }
              className={`mt-3 w-full rounded-xl border-2 p-4 text-slate-900 placeholder:text-slate-500 focus:outline-none ${
                recording ? 'border-red-300 bg-red-50/40' : 'border-slate-300 bg-white focus:border-[#0F766E]'
              }`}
            />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={extracting || recording || !narrative.trim()}
              onClick={() => handleExtractText()}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0F766E] px-5 font-semibold text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-5 w-5" aria-hidden="true" />
              {extracting ? 'Finding medicines and symptoms…' : 'Find medicines & symptoms'}
            </button>
            <VoiceRecorderButton
              recordAudio={aiReader}
              disabled={extracting}
              onRecordingChange={handleRecordingChange}
              onLiveText={(t) => setNarrative(joinText(voiceBaseRef.current, t))}
              onFinished={handleVoiceFinished}
            />
          </div>
          {!extracting && !recording && (
            <p className="text-slate-600">
              After writing, tap <span className="font-semibold text-slate-800">Find medicines &amp; symptoms</span>.{' '}
              {aiReader ? 'AI' : 'We'} will pick them out of your words and fill in the answers below for you to check.
            </p>
          )}

          {extracting && (
            <p className="flex items-center gap-3 text-slate-700" aria-live="polite">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-[#0F766E]" />
              Reading what you said. This can take up to 20 seconds.
            </p>
          )}

          <div className="border-t border-slate-200 pt-4">
            <div className="mb-2 text-slate-700">Or try an example:</div>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => {
                    setNarrative(ex.text)
                    handleExtractText(ex.text)
                  }}
                  className="min-h-11 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </div>

          {notice && <p className="rounded-xl bg-amber-50 px-4 py-3 text-amber-950">{notice}</p>}

          {usedOutsideAi !== null && !extracting && (
            <p className="rounded-xl bg-slate-100 px-4 py-3 text-slate-700">
              {usedOutsideAi
                ? 'Done. Please check the medicines and symptoms below and correct anything that is wrong.'
                : 'Done, without using any outside service. Please check the medicines and symptoms below.'}
            </p>
          )}
        </section>
      )}

      <form onSubmit={handleSubmit} className="space-y-8">
        <section className={`${card} space-y-5`}>
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Your medicines</h2>
            <p className="mt-1 text-slate-700">
              Add every medicine taken around that time, including ones bought without a prescription.
            </p>
          </div>

          <BrandAutocomplete
            selected={medicines}
            onAdd={(entry) => setMedicines((prev) => [...prev, entry])}
            onRemove={(idx) => setMedicines((prev) => prev.filter((_, i) => i !== idx))}
            onUpdateDose={(idx, dose) =>
              setMedicines((prev) => prev.map((m, i) => (i === idx ? { ...m, dose_text: dose } : m)))
            }
            onToggleConfirm={(idx, confirmed) =>
              setMedicines((prev) => prev.map((m, i) => (i === idx ? { ...m, confirmed_by_user: confirmed } : m)))
            }
            onChangeRole={(idx, role) =>
              setMedicines((prev) => prev.map((m, i) => (i === idx ? { ...m, medicine_role: role } : m)))
            }
          />

          {duplicateAlerts.map((dup) => (
            <div key={dup.canonical_salt} className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-amber-700" />
                <p>
                  <span className="font-semibold">{listWords(dup.brands)} contain the same medicine</span> (
                  {dup.display_name.toLowerCase()}). Taking them together can mean taking too much of it.
                </p>
              </div>
            </div>
          ))}

          {conditionAlerts.map((a) => (
            <div key={a.rule_id} className="rounded-xl border border-orange-300 bg-orange-50 p-4 text-orange-950">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-orange-700" />
                <p>
                  <span className="font-semibold">
                    {listWords(a.salts)} needs extra care because you have had {a.condition_label}.
                  </span>{' '}
                  {a.why}
                </p>
              </div>
            </div>
          ))}
        </section>

        <section className={`${card} space-y-5`}>
          <div>
            <h2 className="text-xl font-semibold text-slate-900">What are you feeling?</h2>
            <p className="mt-1 text-slate-700">Search in simple words, like vomiting, rash or dizziness.</p>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={symptomQuery}
              onChange={(e) => setSymptomQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addSymptom(symptomSuggestions[0])
                }
              }}
              aria-label="Search for a symptom"
              placeholder="For example: headache"
              className="min-h-12 flex-1 rounded-xl border-2 border-slate-300 bg-white px-4 text-slate-900 placeholder:text-slate-500 focus:border-[#0F766E] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => addSymptom(symptomSuggestions[0])}
              disabled={!symptomQuery.trim()}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-5 w-5" />
              Add
            </button>
          </div>

          {symptomHint && <p className="text-amber-800">{symptomHint}</p>}

          {unmatched.map((u, uIdx) => (
            <div key={u.raw_phrase} className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-amber-950">
                  <span className="font-semibold">Not understood:</span> “{u.raw_phrase}”. Which of these is closest?
                </p>
                <button
                  type="button"
                  onClick={() => setUnmatched((prev) => prev.filter((_, i) => i !== uIdx))}
                  aria-label={`Remove “${u.raw_phrase}”`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {u.suggestions.map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => {
                      addSymptom(pt, u.raw_phrase)
                      setUnmatched((prev) => prev.filter((_, i) => i !== uIdx))
                    }}
                    className="min-h-11 rounded-xl border border-amber-400 bg-white px-3.5 text-slate-900 hover:bg-amber-100 cursor-pointer"
                  >
                    {plainSymptom(pt)}
                  </button>
                ))}
              </div>
              <p className="text-amber-900">None of these? Remove it and search for it in the box above.</p>
            </div>
          ))}

          {symptomQuery.trim() && symptomSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {symptomSuggestions.slice(0, 8).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => addSymptom(pt)}
                  className="min-h-11 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  {plainSymptom(pt)}
                </button>
              ))}
            </div>
          )}

          {symptoms.length > 0 && (
            <ul className="space-y-2.5">
              {symptoms.map((sym, idx) => {
                const plain = plainSymptom(sym.meddra_pt)
                return (
                  <li
                    key={`${sym.meddra_pt}-${idx}`}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3"
                  >
                    <div className="space-y-0.5">
                      <div className="text-lg font-semibold text-slate-900">{plain}</div>
                      {sym.raw_phrase.toLowerCase() !== sym.meddra_pt.toLowerCase() &&
                        sym.raw_phrase.toLowerCase() !== plain.toLowerCase() && (
                          <div className="text-slate-600">You said: “{sym.raw_phrase}”</div>
                        )}
                      {plain !== sym.meddra_pt && <div className="text-slate-600">Medical term: {sym.meddra_pt}</div>}
                      {/* Only offer alternatives when the match itself is uncertain; for exact or
                          alias matches the fuzzy neighbours are unrelated medical terms. */}
                      {sym.confidence < 0.84 && sym.alternatives.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-slate-700">
                          <span>Not sure we understood. Did you mean:</span>
                          {sym.alternatives.map((alt) => (
                            <button
                              key={alt}
                              type="button"
                              onClick={() =>
                                setSymptoms((prev) =>
                                  prev.map((item, i) => (i === idx ? { ...item, meddra_pt: alt, confidence: 1.0 } : item))
                                )
                              }
                              className="font-medium text-[#0F766E] underline cursor-pointer"
                            >
                              {plainSymptom(alt)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSymptoms((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${plain}`}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <FollowUpCard value={followUp} onChange={setFollowUp} suggestedHistory={historyHints} />

        {error && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900" role="alert">
            {error}
          </div>
        )}

        <div className="space-y-3">
          <button
            type="submit"
            disabled={submitting}
            className="min-h-14 w-full rounded-2xl bg-[#0F766E] px-6 text-lg font-semibold text-white hover:bg-[#0D655E] disabled:opacity-60 cursor-pointer sm:w-auto"
          >
            {submitting ? 'Checking…' : 'Check my symptoms'}
          </button>
          {stillNeeded.length > 0 && <p className="text-slate-700">Still needed: {listWords(stillNeeded)}.</p>}
          <p className="text-slate-600">We do not save your name or what you typed.</p>
        </div>
      </form>
    </div>
  )
}
