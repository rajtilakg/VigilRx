import React, { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowDown, CheckCircle2, History, Keyboard, ListChecks, Phone, Plus, Users, X, Sparkles } from 'lucide-react'
import {
  api,
  ConditionCode,
  ConditionRiskAlert,
  DrugInteractionAlert,
  DuplicateIngredientAlert,
  SafetyReceiptResponse,
  SymptomCandidate,
} from '../lib/api'
import { BrandAutocomplete, SelectedMedicineEntry } from '../components/BrandAutocomplete'
import { FollowUpCard, FollowUpState } from '../components/FollowUpCard'
import { SafetyReceiptCard } from '../components/SafetyReceiptCard'
import { VoiceRecorderButton } from '../components/VoiceRecorderButton'
import { InteractionAlertBox } from '../components/InteractionAlerts'
import { StripScanButton } from '../components/StripScanButton'
import { WelcomeStrip } from '../components/WelcomeStrip'
import { conditionName, listWords, plainSymptom } from '../lib/plainLanguage'
import { errorText, getLang, tr } from '../lib/lang'
import { usePastReports } from '../lib/pastReports'
import { Profile, useCabinet } from '../lib/cabinet'

// The example texts stay as people would type them (English and Hinglish); the labels follow the language.
const EXAMPLES = [
  {
    label: 'Two fever medicines together',
    labelHi: 'बुखार की दो दवाएँ एक साथ',
    text: 'I took Dolo 650 and Combiflam together yesterday for fever and body pain, now having severe stomach acidity and nausea.',
  },
  {
    label: 'Past ulcer and a painkiller',
    labelHi: 'पुराना अल्सर और दर्द की दवा',
    text: 'I had a stomach ulcer two years ago. I took Brufen 400 yesterday for back pain and now I have stomach burning.',
  },
  {
    label: 'In Hinglish',
    labelHi: 'हिंग्लिश में',
    text: 'Maine Pan-D aur Azithral 500 liya tha, ab muh mein ajeeb metallic taste aur chakkar aa raha hai.',
  },
  {
    label: 'Swelling and breathing trouble',
    labelHi: 'सूजन और साँस की तकलीफ़',
    text: 'Took Augmentin 625 two hours ago, now having lip swelling and difficulty breathing.',
  },
]

const EMPTY_FOLLOW_UP: FollowUpState = {
  onset_timing: '',
  dechallenge: '',
  concurrent_meds_flag: '',
  patient_intensity: '',
  serious_outcome_status: '',
  age_group: '',
  sex: '',
  city: '',
  state: '',
  medical_history: [],
}

const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-8'

/** Filled in from the lookup page ("Report it") or from My medicines. */
export interface ReportPrefill {
  /** Shown to the person, e.g. "Papa’s medicines" or "Test scenario S15". */
  source?: string
  /** Optional free-text description to pre-fill in "Type or speak" mode. */
  narrative?: string
  medicines: { brand: string; dose_text?: string; role: SelectedMedicineEntry['medicine_role'] }[]
  followUp?: Partial<FollowUpState>
}

export const ReportIntakePage: React.FC<{
  prefill?: ReportPrefill | null
  onPrefillUsed?: () => void
  onViewTrends?: () => void
  onOpenCabinet?: () => void
  onOpenLookup?: () => void
  onOpenPastReports?: () => void
}> = ({
  onViewTrends,
  onOpenCabinet,
  onOpenLookup,
  onOpenPastReports,
  prefill,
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
  const [interactionAlerts, setInteractionAlerts] = useState<DrugInteractionAlert[]>([])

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
  const { reports: pastReports, saveReport } = usePastReports()
  const { profiles, setActive: setActiveCabinetProfile } = useCabinet()
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null)
  const narrativeRef = useRef<HTMLTextAreaElement | null>(null)
  const medicinesSectionRef = useRef<HTMLElement | null>(null)
  // Medicines that came from the pre-fill: kept when the typed text doesn't mention them.
  const prefilledRef = useRef<SelectedMedicineEntry[]>([])
  const skipPrecheckSigRef = useRef<string | null>(null)
  const [prefillSource, setPrefillSource] = useState<string | null>(null)

  useEffect(() => {
    if (!prefill) return
    // Clearing the pre-fill re-runs this effect, so the lookup below must not be cancelled by cleanup.
    // Adding twice (StrictMode) is harmless: medicines already in the list are skipped.
    onPrefillUsed?.()
    if (prefill.followUp) {
      const f = prefill.followUp
      setFollowUp((prev) => {
        const next = { ...prev }
        for (const [k, v] of Object.entries(f)) {
          if (v !== '' && v !== undefined && !(Array.isArray(v) && v.length === 0)) (next as any)[k] = v
        }
        return next
      })
    }
    if (prefill.source) {
      setPrefillSource(prefill.source)
      const matched = profiles.find((p) => p.nickname.toLowerCase() === prefill.source?.toLowerCase())
      setSelectedProfileId(matched ? matched.id : null)
    }
    if (prefill.narrative) {
      setReceipt(null)
      setEntryMode('type')
      setNarrative(prefill.narrative)
      setMedicines([])
      setSymptoms([])
      setUnmatched([])
      setError(null)
      setNotice(null)
      prefilledRef.current = []
      requestAnimationFrame(() => narrativeRef.current?.focus())
    }
    if (!prefill.medicines.length) return
    Promise.all(prefill.medicines.map((m) => api.resolveDrug(m.brand).catch(() => null))).then((identities) => {
      const entries: SelectedMedicineEntry[] = []
      identities.forEach((identity, i) => {
        const m = prefill.medicines[i]
        if (!identity || identity.identity_confidence === 'unresolved' || !identity.salts.length) return
        entries.push({
          brand_input: m.brand,
          dose_text: m.dose_text || identity.salts.map((s) => s.strength).filter(Boolean).join(' + '),
          identity,
          confirmed_by_user: true,
          medicine_role: m.role,
        })
      })
      prefilledRef.current = entries
      setMedicines((prev) => [
        ...prev,
        ...entries.filter((e) => !prev.some((p) => p.identity.resolved_brand === e.identity.resolved_brand)),
      ])
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill])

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
      setInteractionAlerts([])
      setEmergencyTriggered(false)
      return
    }
    const sig = JSON.stringify([medNames, pts, [...followUp.medical_history].sort()])
    if (skipPrecheckSigRef.current === sig) {
      skipPrecheckSigRef.current = null
      return
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.precheckSafety(medNames, pts, followUp.medical_history)
        setDuplicateAlerts(res.duplicate_alerts)
        setConditionAlerts(res.condition_alerts ?? [])
        setInteractionAlerts(res.interaction_alerts ?? [])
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
    const extracted: SelectedMedicineEntry[] = res.resolved_medicines.map((rm, idx) => ({
      brand_input: res.medicines[idx]?.brand_or_name || rm.query,
      dose_text: res.medicines[idx]?.dose_text || rm.salts.map((s) => s.strength).filter(Boolean).join(' + '),
      identity: rm,
      confirmed_by_user: !rm.needs_confirmation,
      medicine_role: res.medicines[idx]?.role || 'suspected',
    }))
    // Pre-filled medicines (from My medicines) stay unless the text names them again. If the text names
    // a medicine of its own as the cause, the pre-filled ones become "also taking".
    const textHasSuspect = extracted.some((m) => m.medicine_role === 'suspected')
    const kept = prefilledRef.current
      .filter((p) => !extracted.some((e) => e.identity.resolved_brand === p.identity.resolved_brand))
      .map((p) => (textHasSuspect && p.medicine_role === 'suspected' ? { ...p, medicine_role: 'concomitant' as const } : p))
    setMedicines([...extracted, ...kept])
    setSymptoms(res.symptoms)
    setUnmatched(res.unmatched_symptoms ?? [])
    setNotice(res.ai_failed ? 'ai_busy' : null)
    // Sticky for this text: only a new extraction or a form reset clears it.
    setTextEmergencyTriggered(res.emergency_triggered)
    setDuplicateAlerts(res.duplicate_alerts)

    const hints = res.medical_history_hints ?? []
    setHistoryHints(hints)
    const mergedHistory = Array.from(new Set([...followUp.medical_history, ...hints]))
    // When no extra prefilled meds or prior history were merged in, /extract already computed
    // duplicate, condition, and interaction alerts — apply them immediately and skip a redundant precheck call.
    if (kept.length === 0 && mergedHistory.length === hints.length && res.condition_alerts && res.interaction_alerts) {
      setConditionAlerts(res.condition_alerts)
      setInteractionAlerts(res.interaction_alerts)
      const activeNames = extracted
        .filter((m) => m.medicine_role !== 'previous')
        .map((m) => m.identity.resolved_brand || m.brand_input)
      const pts = res.symptoms.map((s) => s.meddra_pt)
      skipPrecheckSigRef.current = JSON.stringify([activeNames, pts, [...mergedHistory].sort()])
    }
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
      sex:
        res.sex_hint && ['female', 'male', 'other'].includes(res.sex_hint)
          ? (res.sex_hint as FollowUpState['sex'])
          : prev.sex,
      city: prev.city || res.city_hint || '',
      state: prev.state || res.state_hint || '',
    }))
  }

  const handleExtractText = async (textToParse?: string) => {
    const src = (textToParse ?? narrative).trim()
    if (!src) return
    const savedScrollY = window.scrollY
    setExtracting(true)
    setError(null)
    try {
      applyExtraction(await api.extractText(src))
      requestAnimationFrame(() => window.scrollTo({ top: savedScrollY }))
    } catch (err: any) {
      setError(
        errorText(
          err,
          'Something went wrong. Please try again, or pick from the lists instead.',
          'कुछ गड़बड़ हो गई। फिर कोशिश करें, या सूची से चुनें।'
        )
      )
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
      else
        setError(
          tr(
            'We did not hear anything. Please try again, closer to the phone, or type instead.',
            'हमें कुछ सुनाई नहीं दिया। फ़ोन के पास आकर फिर कोशिश करें, या लिखकर बताएँ।'
          )
        )
      return
    }
    setExtracting(true)
    setError(null)
    try {
      const res = await api.extractAudio(blob)
      const heard = res.transcript?.trim() || liveText.trim()
      if (!heard) {
        setError(
          tr(
            'We could not make out the recording. Please try again, or type instead.',
            'रिकॉर्डिंग समझ नहीं आई। फिर कोशिश करें, या लिखकर बताएँ।'
          )
        )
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
      setError(
        errorText(err, 'We could not understand the recording. Please type instead.', 'रिकॉर्डिंग समझ नहीं आई। कृपया लिखकर बताएँ।')
      )
    } finally {
      setExtracting(false)
    }
  }

  // Only terms from the list can be added; free text that matches nothing gets a hint instead.
  const addSymptom = (pt: string | undefined, rawPhrase?: string) => {
    const clean = (pt || '').trim()
    if (!clean) {
      setSymptomHint('not_found')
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
  if (!medicines.length) stillNeeded.push(tr('add a medicine', 'दवा जोड़ें'))
  if (needsMedicineCheck) stillNeeded.push(tr('check the medicine marked in orange', 'नारंगी निशान वाली दवा जाँचें'))
  if (!symptoms.length) stillNeeded.push(tr('add what you are feeling', 'बताएँ कि आपको क्या महसूस हो रहा है'))
  if (unmatched.length)
    stillNeeded.push(tr('choose a match for the words marked “not understood”', '“समझ नहीं आया” वाले शब्दों का सही मिलान चुनें'))
  if (!followUp.onset_timing) stillNeeded.push(tr('say when it started (Q1)', 'बताएँ परेशानी कब शुरू हुई (सवाल 1)'))
  if (!followUp.dechallenge) stillNeeded.push(tr('say if stopping helped (Q2)', 'बताएँ दवा रोकने से आराम मिला या नहीं (सवाल 2)'))
  if (!followUp.patient_intensity) stillNeeded.push(tr('say how bad it is (Q3)', 'बताएँ परेशानी कितनी है (सवाल 3)'))
  if (!followUp.serious_outcome_status) stillNeeded.push(tr('answer the hospital/ER question (Q4)', 'अस्पताल/इमरजेंसी वाला सवाल भरें (सवाल 4)'))
  if (!followUp.concurrent_meds_flag) stillNeeded.push(tr('answer the other-medicines question (Q5)', 'बाकी दवाओं वाला सवाल भरें (सवाल 5)'))
  if (!followUp.age_group) stillNeeded.push(tr('choose an age group', 'उम्र चुनें'))
  if (!followUp.state) stillNeeded.push(tr('choose your state', 'राज्य चुनें'))
  if (!followUp.city) stillNeeded.push(tr('choose your town', 'शहर चुनें'))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (stillNeeded.length) {
      setError(tr(`Before checking, please ${listWords(stillNeeded)}.`, `जाँच से पहले: ${listWords(stillNeeded)}।`))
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
        sex: followUp.sex || 'unknown',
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
      const submittedMedicines = medicines.map((m) => ({
        brand: m.identity.resolved_brand,
        role: m.medicine_role,
        dose: m.dose_text,
      }))
      const submittedAnswers = {
        age_group: followUp.age_group,
        sex: followUp.sex || 'unknown',
        city: followUp.city.trim(),
        state: followUp.state.trim(),
        onset_timing: followUp.onset_timing,
        dechallenge: followUp.dechallenge,
        concurrent_meds_flag: followUp.concurrent_meds_flag,
      }
      saveReport({
        id: res.report_id,
        savedAt: new Date().toISOString(),
        receipt: res,
        context: {
          age_group: submittedAnswers.age_group,
          sex: submittedAnswers.sex,
          district: submittedAnswers.city,
          state: submittedAnswers.state,
          onset_timing: submittedAnswers.onset_timing,
          dechallenge: submittedAnswers.dechallenge,
          concurrent_meds_flag: submittedAnswers.concurrent_meds_flag,
          roles: Object.fromEntries(submittedMedicines.map((m) => [m.brand.toLowerCase(), m.role])),
        },
        medicines: submittedMedicines,
        answers: submittedAnswers,
      })
      setReceipt(res)
      window.scrollTo({ top: 0 })
    } catch (err: any) {
      setError(errorText(err, 'We could not check this right now. Please try again.', 'अभी जाँच नहीं हो सकी। फिर कोशिश करें।'))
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
    setInteractionAlerts([])
    setUsedOutsideAi(null)
    setExtractionMode(null)
    setHistoryHints([])
    setFollowUp(EMPTY_FOLLOW_UP)
    setError(null)
    prefilledRef.current = []
    setPrefillSource(null)
    setSelectedProfileId(null)
  }

  const applySavedProfile = (profile: Profile) => {
    setActiveCabinetProfile(profile.id)
    setSelectedProfileId(profile.id)
    setPrefillSource(profile.nickname)
    setError(null)
    const activeMeds = profile.medicines.filter((m) => !m.stopped_on)
    const entries: SelectedMedicineEntry[] = activeMeds
      .filter((m) => m.salts && m.salts.length > 0)
      .map((m, idx) => ({
        brand_input: m.brand_input || m.resolved_brand,
        dose_text: m.dose_text || m.salts.map((s) => s.strength).filter(Boolean).join(' + '),
        identity: {
          query: m.brand_input || m.resolved_brand,
          resolved_brand: m.resolved_brand,
          is_discontinued: false,
          identity_confidence: 'exact_catalogue',
          confidence_score: 1,
          needs_confirmation: false,
          resolution_source: 'Saved profile (My medicines)',
          salts: m.salts,
        },
        confirmed_by_user: true,
        medicine_role: idx === 0 ? 'suspected' : 'concomitant',
      }))
    prefilledRef.current = entries
    setMedicines(entries)
    setFollowUp((prev) => ({
      ...prev,
      age_group: profile.age_group || '',
      sex: profile.sex || '',
      state: profile.state || '',
      city: profile.city || '',
      medical_history: [...profile.conditions],
      concurrent_meds_flag: entries.length > 1 ? 'other_meds' : prev.concurrent_meds_flag,
    }))
  }

  const clearSavedProfile = () => {
    setSelectedProfileId(null)
    setPrefillSource(null)
    prefilledRef.current = []
    setMedicines([])
    setFollowUp((prev) => ({
      ...prev,
      age_group: '',
      sex: '',
      state: '',
      city: '',
      medical_history: [],
    }))
  }

  if (receipt) {
    return (
      <div className="mx-auto max-w-3xl px-3.5 py-4 sm:px-6 sm:py-8">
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
          onViewTrends={onViewTrends}
        />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
      <div className="space-y-2 sm:space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-bold leading-snug text-slate-900 sm:text-3xl">
            {tr('Report a problem with a medicine', 'दवा से हुई परेशानी बताएँ')}
          </h1>
          {onOpenPastReports && (
            <button
              type="button"
              onClick={onOpenPastReports}
              className="inline-flex shrink-0 min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 cursor-pointer sm:min-h-10 sm:px-3 sm:py-1.5 sm:text-sm"
            >
              <History className="h-3.5 w-3.5 text-[#0F766E] sm:h-4 sm:w-4" aria-hidden="true" />
              <span>{tr('Past reports', 'पिछली रिपोर्टें')}</span>
              {pastReports.length > 0 && (
                <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[11px] font-semibold text-[#0B5E58] sm:px-2 sm:text-xs">
                  {pastReports.length}
                </span>
              )}
            </button>
          )}
        </div>
        <p className="text-sm text-slate-600 sm:text-lg">
          {tr(
            'Tell us which medicine you took and what you are feeling. We will tell you if it is a known side effect and whether you should see a doctor.',
            'बताएँ कि आपने कौन-सी दवा ली और आपको क्या महसूस हो रहा है। हम बताएँगे कि यह जाना-पहचाना साइड इफ़ेक्ट है या नहीं, और क्या आपको डॉक्टर को दिखाना चाहिए।'
          )}
        </p>
      </div>

      {profiles.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-800">
              <Users className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
              {tr('Fill from saved profile:', 'सेव प्रोफ़ाइल से भरें:')}
            </span>
            {profiles.map((p) => {
              const activePill = selectedProfileId === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={activePill}
                  onClick={() => applySavedProfile(p)}
                  className={`min-h-9 rounded-full border px-3.5 text-sm font-medium transition-colors cursor-pointer ${
                    activePill
                      ? 'border-[#0F766E] bg-[#0F766E] text-white'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {p.nickname}
                </button>
              )
            })}
            {selectedProfileId && (
              <button
                type="button"
                onClick={clearSavedProfile}
                className="min-h-9 rounded-full px-2.5 text-xs font-medium text-slate-600 underline hover:text-slate-900 cursor-pointer sm:text-sm"
              >
                {tr('Someone else', 'कोई और व्यक्ति')}
              </button>
            )}
          </div>
        </section>
      )}

      {!emergencyTriggered && !prefillSource && (
        <WelcomeStrip
          onStartReport={() => {
            setEntryMode('type')
            setTimeout(() => {
              narrativeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              narrativeRef.current?.focus()
            }, 0)
          }}
          onOpenCabinet={() => onOpenCabinet?.()}
          onOpenLookup={() => onOpenLookup?.()}
        />
      )}

      {prefillSource && (
        <p className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-teal-950">
          <span className="font-semibold">
            {prefillSource.trim().toLowerCase() === 'me'
              ? tr('Filled in from your medicines.', 'आपकी दवाइयों से भरा गया।')
              : tr(`Filled in from ${prefillSource}’s medicines.`, `${prefillSource} की दवाइयों से भरा गया।`)}
          </span>{' '}
          {tr(
            'The medicines, age, sex, place and conditions are already below. Now describe what is happening, then check every answer.',
            'दवाएँ, उम्र, लिंग, जगह और बीमारियाँ नीचे पहले से भरी हैं। अब बताएँ कि क्या हो रहा है, फिर हर जवाब जाँच लें।'
          )}
        </p>
      )}

      {emergencyTriggered && (
        <div className="rounded-2xl border-2 border-red-400 border-l-8 border-l-red-600 bg-red-50 p-6" role="alert">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-1 h-7 w-7 shrink-0 text-red-700" />
            <div>
              <h2 className="text-2xl font-bold text-red-900">{tr('Get medical help now', 'अभी डॉक्टरी मदद लें')}</h2>
              <p className="mt-1 text-lg text-red-900">
                {tr(
                  'What you described can be a sign of a serious reaction. Call 112 or go to the nearest hospital. Do not wait to finish this form.',
                  'आपने जो बताया वह किसी गंभीर रिएक्शन का संकेत हो सकता है। 112 पर कॉल करें या सबसे पास के अस्पताल जाएँ। यह फ़ॉर्म पूरा करने का इंतज़ार न करें।'
                )}
              </p>
              <a
                href="tel:112"
                className="mt-4 inline-flex min-h-14 items-center gap-3 rounded-xl bg-red-700 px-6 text-lg font-semibold text-white hover:bg-red-800"
              >
                <Phone className="h-6 w-6" />
                {tr('Call 112', '112 पर कॉल करें')}
              </a>
            </div>
          </div>
        </div>
      )}

      {/* How do you want to tell us? */}
      <div className="space-y-2">
        <div
          className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-1"
          role="radiogroup"
          aria-label={tr('How would you like to tell us?', 'आप कैसे बताना चाहेंगे?')}
        >
          {(
            [
              {
                id: 'type',
                icon: <Keyboard className="h-4 w-4 shrink-0" aria-hidden="true" />,
                title: tr('Type or speak', 'लिखें या बोलें'),
              },
              {
                id: 'lists',
                icon: <ListChecks className="h-4 w-4 shrink-0" aria-hidden="true" />,
                title: tr('Pick from lists', 'सूची से चुनें'),
              },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={entryMode === m.id}
              onClick={() => setEntryMode(m.id)}
              className={`flex min-h-10 items-center justify-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-semibold transition-all cursor-pointer sm:min-h-11 sm:text-base ${
                entryMode === m.id
                  ? 'bg-white text-[#0B5E58] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {m.icon}
              <span>{m.title}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-600 sm:text-sm">
          {entryMode === 'lists'
            ? tr('Nothing you enter is sent to any outside service.', 'आप जो भी भरते हैं, वह किसी बाहरी सेवा को नहीं भेजा जाता।')
            : aiReader
              ? tr(
                  'What you type or say is sent to Google’s Gemini service only to find the medicines and symptoms. It is not saved.',
                  'आप जो लिखते या बोलते हैं, वह सिर्फ़ दवाएँ और लक्षण ढूँढने के लिए Google की Gemini सेवा को भेजा जाता है। इसे सेव नहीं किया जाता।'
                )
              : tr(
                  'What you type is read on our server only to find the medicines and symptoms. It is not saved.',
                  'आप जो लिखते हैं, उसे सिर्फ़ दवाएँ और लक्षण ढूँढने के लिए हमारे सर्वर पर पढ़ा जाता है। इसे सेव नहीं किया जाता।'
                )}
        </p>
      </div>

      {entryMode === 'type' && (
        <section className={`${card} space-y-3.5 sm:space-y-5`}>
          <label className="block">
            <span className="text-base font-semibold text-slate-900 sm:text-xl">{tr('Describe what happened', 'बताएँ क्या हुआ')}</span>
            <span className="mt-0.5 block text-xs text-slate-600 sm:mt-1 sm:text-sm">
              {tr(
                'Name the medicine and how you feel. Please do not write your name or phone number.',
                'दवा का नाम और आप कैसा महसूस कर रहे हैं, लिखें। अपना नाम या फ़ोन नंबर न लिखें।'
              )}
            </span>
            <textarea
              ref={narrativeRef}
              rows={3}
              value={narrative}
              readOnly={recording}
              aria-live={recording ? 'polite' : undefined}
              onChange={(e) => setNarrative(e.target.value)}
              placeholder={
                recording
                  ? tr('Start speaking…', 'बोलना शुरू करें…')
                  : tr(
                      'e.g. Took Dolo 650 yesterday, now feeling dizzy',
                      'जैसे: कल Dolo 650 ली, अब चक्कर आ रहा है'
                    )
              }
              className={`mt-2 w-full rounded-xl border-2 p-3 text-base text-slate-900 placeholder:text-slate-500 focus:outline-none sm:mt-3 sm:p-4 ${
                recording ? 'border-red-300 bg-red-50/40' : 'border-slate-300 bg-white focus:border-[#0F766E]'
              }`}
            />
          </label>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-start sm:gap-3">
            <button
              type="button"
              disabled={extracting || recording || !narrative.trim()}
              onClick={() => handleExtractText()}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-semibold text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer sm:min-h-12 sm:w-auto sm:text-base"
            >
              <Sparkles className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
              {extracting
                ? tr('Finding medicines and symptoms…', 'दवाएँ और लक्षण ढूँढ रहे हैं…')
                : tr('Find medicines & symptoms', 'दवाएँ और लक्षण ढूँढें')}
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
            <p className="text-xs text-slate-600 sm:text-sm">
              {getLang() === 'hi' ? (
                <>
                  लिखने के बाद <span className="font-semibold text-slate-800">दवाएँ और लक्षण ढूँढें</span> दबाएँ।{' '}
                  {aiReader ? 'AI' : 'हम'} आपके शब्दों से इन्हें चुनकर नीचे जवाब भर देंगे, ताकि आप जाँच सकें।
                </>
              ) : (
                <>
                  After writing, tap <span className="font-semibold text-slate-800">Find medicines &amp; symptoms</span>.{' '}
                  {aiReader ? 'AI' : 'We'} will pick them out of your words and fill in the answers below for you to check.
                </>
              )}
            </p>
          )}

          {extracting && (
            <p className="flex items-center gap-3 text-sm text-slate-700 sm:text-base" aria-live="polite">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-[#0F766E]" />
              {tr('Reading what you said. This can take up to 20 seconds.', 'आपकी बात पढ़ रहे हैं। इसमें 20 सेकंड तक लग सकते हैं।')}
            </p>
          )}

          <div className="border-t border-slate-200 pt-3 sm:pt-4">
            <div className="mb-2 text-xs font-medium text-slate-700 sm:text-sm">{tr('Or try an example:', 'या कोई उदाहरण आज़माएँ:')}</div>
            <div className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => {
                    setNarrative(ex.text)
                    handleExtractText(ex.text)
                  }}
                  className="shrink-0 whitespace-nowrap min-h-9 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 cursor-pointer sm:min-h-11 sm:px-3.5 sm:text-sm"
                >
                  {tr(ex.label, ex.labelHi)}
                </button>
              ))}
            </div>
          </div>

          {notice && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-amber-950">
              {tr(
                'The smart reader is busy right now, so we used a simpler one. Please check everything below carefully.',
                'स्मार्ट रीडर अभी व्यस्त है, इसलिए हमने एक आसान रीडर इस्तेमाल किया। नीचे सब कुछ ध्यान से जाँचें।'
              )}
            </p>
          )}

          {usedOutsideAi !== null && !extracting && (
            <div className="space-y-2.5 rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 text-sm text-slate-800 sm:p-4" role="status">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E]" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold text-slate-900">
                    {medicines.length || symptoms.length
                      ? usedOutsideAi
                        ? tr('AI filled in what it found below:', 'AI ने नीचे यह जानकारी भर दी है:')
                        : tr('Filled in from your words (without outside AI):', 'आपके शब्दों से नीचे यह भरा गया है (बिना बाहरी AI के):')
                      : tr('Nothing matched automatically. Please add your medicine and symptoms below.', 'अपने-आप कुछ नहीं मिला। कृपया नीचे दवा और लक्षण जोड़ें।')}
                  </p>
                  {(medicines.length > 0 || symptoms.length > 0) && (
                    <ul className="space-y-0.5 text-slate-700">
                      {medicines.length > 0 && (
                        <li>
                          <span className="font-medium text-slate-900">{tr('Medicines:', 'दवाइयाँ:')}</span>{' '}
                          {medicines.map((m) => m.identity.resolved_brand).join(', ')}
                        </li>
                      )}
                      {symptoms.length > 0 && (
                        <li>
                          <span className="font-medium text-slate-900">{tr('Symptoms:', 'लक्षण:')}</span>{' '}
                          {symptoms.map((s) => plainSymptom(s.meddra_pt)).join(', ')}
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => medicinesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-300 bg-white px-3.5 py-1.5 text-sm font-semibold text-[#0B5E58] hover:bg-teal-50 cursor-pointer"
              >
                <span>{tr('Review & answer questions below', 'नीचे जाँचें और सवाल भरें')}</span>
                <ArrowDown className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
      )}

      <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-8">
        <section ref={medicinesSectionRef} className={`${card} scroll-mt-20 space-y-4 sm:space-y-5`}>
          <div>
            <h2 className="text-lg font-semibold text-slate-900 sm:text-xl">{tr('Your medicines', 'आपकी दवाएँ')}</h2>
            <p className="mt-1 text-sm text-slate-700 sm:text-base">
              {tr(
                'Add every medicine taken around that time, including ones bought without a prescription.',
                'उस समय के आसपास ली गई हर दवा जोड़ें, बिना पर्चे के खरीदी गई दवाएँ भी।'
              )}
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

          {/* Or read the name from a photo of the strip; the person confirms each one. */}
          <StripScanButton
            onConfirm={(identity) =>
              setMedicines((prev) =>
                prev.some((m) => m.identity.resolved_brand === identity.resolved_brand)
                  ? prev
                  : [
                      ...prev,
                      {
                        brand_input: identity.resolved_brand,
                        dose_text: identity.salts.map((s) => s.strength).filter(Boolean).join(' + '),
                        identity,
                        confirmed_by_user: true,
                        medicine_role: 'suspected',
                      },
                    ]
              )
            }
          />

          {interactionAlerts.map((a) => (
            <InteractionAlertBox key={a.rule_id} alert={a} />
          ))}

          {duplicateAlerts.map((dup) => (
            <div key={dup.canonical_salt} className="rounded-xl border border-amber-300 border-l-8 border-l-amber-500 bg-amber-50 p-4 text-amber-950">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-amber-700" />
                <p>
                  {getLang() === 'hi' ? (
                    <>
                      <span className="font-semibold">{listWords(dup.brands)} में एक ही दवा है</span> ({dup.display_name})।
                      इन्हें साथ लेने से यह दवा ज़रूरत से ज़्यादा हो सकती है।
                    </>
                  ) : (
                    <>
                      <span className="font-semibold">{listWords(dup.brands)} contain the same medicine</span> (
                      {dup.display_name.toLowerCase()}). Taking them together can mean taking too much of it.
                    </>
                  )}
                </p>
              </div>
            </div>
          ))}

          {conditionAlerts.map((a) => (
            <div key={a.rule_id} className="rounded-xl border border-orange-300 border-l-8 border-l-orange-600 bg-orange-50 p-4 text-orange-950">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-orange-700" />
                <p>
                  <span className="font-semibold">
                    {tr(
                      `${listWords(a.salts)} needs extra care because you have had ${a.condition_label}.`,
                      `${listWords(a.salts)} में ख़ास सावधानी चाहिए, क्योंकि आपको पहले ${a.condition_label_hi || conditionName(a.condition)} रहा है।`
                    )}
                  </span>{' '}
                  {tr(a.why, a.why_hi || a.why)}
                </p>
              </div>
            </div>
          ))}
        </section>

        <section className={`${card} space-y-4 sm:space-y-5`}>
          <div>
            <h2 className="text-lg font-semibold text-slate-900 sm:text-xl">{tr('What are you feeling?', 'आपको क्या महसूस हो रहा है?')}</h2>
            <p className="mt-1 text-sm text-slate-700 sm:text-base">
              {tr(
                'Search in simple words, like vomiting, rash or dizziness.',
                'आसान अंग्रेज़ी शब्दों में खोजें, जैसे vomiting, rash या dizziness।'
              )}
            </p>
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
              aria-label={tr('Search for a symptom', 'लक्षण खोजें')}
              placeholder={tr('For example: headache', 'जैसे: headache, vomiting')}
              className="min-h-12 min-w-0 flex-1 rounded-xl border-2 border-slate-300 bg-white px-4 text-slate-900 placeholder:text-slate-500 focus:border-[#0F766E] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => addSymptom(symptomSuggestions[0])}
              disabled={!symptomQuery.trim()}
              className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-5 w-5" />
              {tr('Add', 'जोड़ें')}
            </button>
          </div>

          {symptomHint && (
            <p className="text-amber-800">
              {tr(
                'We could not find that. Try other simple words, like “stomach pain” or “itching”.',
                'यह नहीं मिला। दूसरे आसान शब्द आज़माएँ, जैसे “stomach pain” या “itching”।'
              )}
            </p>
          )}

          {unmatched.map((u, uIdx) => (
            <div key={u.raw_phrase} className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-amber-950">
                  <span className="font-semibold">{tr('Not understood:', 'समझ नहीं आया:')}</span> “{u.raw_phrase}”.{' '}
                  {tr('Which of these is closest?', 'इनमें से कौन-सा सबसे पास है?')}
                </p>
                <button
                  type="button"
                  onClick={() => setUnmatched((prev) => prev.filter((_, i) => i !== uIdx))}
                  aria-label={tr(`Remove “${u.raw_phrase}”`, `“${u.raw_phrase}” हटाएँ`)}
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
              <p className="text-amber-900">
                {tr('None of these? Remove it and search for it in the box above.', 'इनमें से कोई नहीं? इसे हटाकर ऊपर के बॉक्स में खोजें।')}
              </p>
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
                          <div className="text-slate-600">
                            {tr('You said', 'आपने कहा')}: “{sym.raw_phrase}”
                          </div>
                        )}
                      {plain !== sym.meddra_pt && (
                        <div className="text-slate-600">
                          {tr('Medical term', 'डॉक्टरी शब्द')}: {sym.meddra_pt}
                        </div>
                      )}
                      {/* Only offer alternatives when the match itself is uncertain; for exact or
                          alias matches the fuzzy neighbours are unrelated medical terms. */}
                      {sym.confidence < 0.84 && sym.alternatives.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-slate-700">
                          <span>{tr('Not sure we understood. Did you mean:', 'पक्का नहीं कि हम समझे। क्या आपका मतलब था:')}</span>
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
                      aria-label={tr(`Remove ${plain}`, `${plain} हटाएँ`)}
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
            className="min-h-12 w-full rounded-2xl bg-[#0F766E] px-6 text-base font-semibold text-white hover:bg-[#0D655E] disabled:opacity-60 cursor-pointer sm:min-h-14 sm:w-auto sm:text-lg"
          >
            {submitting ? tr('Checking…', 'जाँच हो रही है…') : tr('Check my symptoms', 'मेरे लक्षण जाँचें')}
          </button>
          {stillNeeded.length > 0 && (
            <p className="text-slate-700">
              {tr('Still needed', 'अभी बाकी')}: {listWords(stillNeeded)}
              {tr('.', '।')}
            </p>
          )}
          <p className="text-slate-600">
            {tr('We do not save your name or what you typed.', 'हम आपका नाम या आपने जो लिखा, वह सेव नहीं करते।')}
          </p>
        </div>
      </form>
    </div>
  )
}
