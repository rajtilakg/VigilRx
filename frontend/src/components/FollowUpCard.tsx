import React, { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { api, type ConditionCode, type PlaceList } from '../lib/api'
import { CONDITIONS, conditionLabel } from '../lib/plainLanguage'
import { tr } from '../lib/lang'

export interface FollowUpState {
  onset_timing: '' | 'within_hours' | '1_to_7_days' | 'over_7_days' | 'before_drug' | 'unsure'
  dechallenge: '' | 'improved_after_stopping' | 'no_change' | 'not_stopped' | 'unsure'
  concurrent_meds_flag: '' | 'none' | 'other_meds' | 'unsure'
  patient_intensity: '' | 'mild' | 'moderate' | 'severe'
  serious_outcome_status: '' | 'yes' | 'no' | 'unknown'
  age_group: '' | '0-12' | '13-25' | '26-45' | '46-64' | '65+'
  sex: '' | 'female' | 'male' | 'other' | 'unknown'
  city: string
  state: string
  medical_history: ConditionCode[]
}

interface FollowUpCardProps {
  value: FollowUpState
  onChange: (next: FollowUpState) => void
  /** Illnesses we spotted in what the person typed; shown so they can confirm. */
  suggestedHistory?: ConditionCode[]
}

const chipClass = (active: boolean) =>
  `inline-flex min-h-10 items-center gap-1.5 rounded-xl border-2 px-3 py-1.5 text-left text-sm font-medium transition-colors cursor-pointer sm:min-h-12 sm:gap-2 sm:px-4 sm:py-2 sm:text-base ${
    active
      ? 'border-[#0F766E] bg-teal-50 text-[#0B5E58]'
      : 'border-slate-300 bg-white text-slate-800 hover:border-slate-400'
  }`

const Question: React.FC<{ number: number; title: string; hint?: string; children: React.ReactNode }> = ({
  number,
  title,
  hint,
  children,
}) => (
  <fieldset className="space-y-2.5 sm:space-y-3">
    <legend className="text-base font-semibold text-slate-900 sm:text-lg">
      <span className="mr-2 text-slate-500">{number}.</span>
      {title}
    </legend>
    {hint && <p className="-mt-1 text-xs text-slate-600 sm:text-sm">{hint}</p>}
    {children}
  </fieldset>
)

function ChoiceGroup<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: { id: T; label: string }[]
  selected: T
  onSelect: (id: T) => void
}) {
  return (
    <div className="flex flex-wrap gap-2.5" role="radiogroup">
      {options.map((opt) => {
        const active = selected === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(opt.id)}
            className={chipClass(active)}
          >
            {active && <Check className="h-5 w-5 shrink-0" />}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

const inputClass =
  'w-full min-h-12 rounded-xl border-2 border-slate-300 bg-white px-4 text-slate-900 placeholder:text-slate-500 focus:border-[#0F766E] focus:outline-none'
const selectClass = `${inputClass} cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500`

// Loaded once per visit; the same list the server checks reports against.
let placesCache: Promise<PlaceList> | null = null
function loadPlaces(): Promise<PlaceList> {
  if (!placesCache) placesCache = api.getPlaces().catch((e) => ((placesCache = null), Promise.reject(e)))
  return placesCache
}

/** State first, then the towns of that state, so every report spells places the same way. */
const PlacePicker: React.FC<{ value: FollowUpState; onChange: (next: FollowUpState) => void }> = ({
  value,
  onChange,
}) => {
  const [places, setPlaces] = useState<PlaceList | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    loadPlaces()
      .then((p) => live && setPlaces(p))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [])

  if (failed) {
    return (
      <p className="text-red-800">
        {tr('The list of places could not be loaded. Please reload the page.', 'जगहों की सूची लोड नहीं हो सकी। पेज दोबारा लोड करें।')}
      </p>
    )
  }
  const towns = places?.states.find((s) => s.name === value.state)?.towns ?? []
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block">
        <span className="mb-1.5 block font-medium text-slate-900">{tr('State', 'राज्य')}</span>
        <select
          value={value.state}
          disabled={!places}
          onChange={(e) => {
            const state = e.target.value
            const keep = places?.states.find((s) => s.name === state)?.towns.includes(value.city)
            onChange({ ...value, state, city: keep || value.city === places?.other ? value.city : '' })
          }}
          autoComplete="address-level1"
          className={selectClass}
        >
          <option value="">{places ? tr('Choose your state', 'अपना राज्य चुनें') : tr('Loading…', 'लोड हो रहा है…')}</option>
          {places?.states.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1.5 block font-medium text-slate-900">{tr('Town or district', 'शहर या ज़िला')}</span>
        <select
          value={value.city}
          disabled={!value.state}
          onChange={(e) => onChange({ ...value, city: e.target.value })}
          autoComplete="address-level2"
          className={selectClass}
        >
          <option value="">
            {value.state
              ? tr('Choose your town or nearest one', 'अपना शहर या सबसे पास वाला चुनें')
              : tr('Choose a state first', 'पहले राज्य चुनें')}
          </option>
          {towns.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          {value.state && places && <option value={places.other}>{tr('Other (not in this list)', 'अन्य (इस सूची में नहीं)')}</option>}
        </select>
      </label>
    </div>
  )
}

export const FollowUpCard: React.FC<FollowUpCardProps> = ({ value, onChange, suggestedHistory = [] }) => {
  const toggleCondition = (code: ConditionCode) => {
    const has = value.medical_history.includes(code)
    onChange({
      ...value,
      medical_history: has ? value.medical_history.filter((c) => c !== code) : [...value.medical_history, code],
    })
  }

  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:space-y-7 sm:p-8">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 sm:text-xl">{tr('A few questions', 'कुछ सवाल')}</h2>
        <p className="mt-1 text-sm text-slate-700 sm:text-base">
          {tr('These help us and your doctor understand what happened.', 'इनसे हमें और आपके डॉक्टर को समझने में मदद मिलती है कि क्या हुआ।')}
        </p>
      </div>

      <Question number={1} title={tr('When did the problem start?', 'परेशानी कब शुरू हुई?')}>
        <ChoiceGroup
          selected={value.onset_timing}
          onSelect={(v) => onChange({ ...value, onset_timing: v })}
          options={[
            { id: 'within_hours', label: tr('A few hours after the medicine', 'दवा लेने के कुछ घंटों बाद') },
            { id: '1_to_7_days', label: tr('1 to 7 days after', '1 से 7 दिन बाद') },
            { id: 'over_7_days', label: tr('More than a week after', 'एक हफ़्ते से ज़्यादा बाद') },
            { id: 'before_drug', label: tr('Before I took the medicine', 'दवा लेने से पहले') },
            { id: 'unsure', label: tr('Not sure', 'पता नहीं') },
          ]}
        />
      </Question>

      <Question number={2} title={tr('Did it get better after you stopped or reduced the medicine?', 'दवा बंद करने या कम करने पर क्या आराम मिला?')}>
        <ChoiceGroup
          selected={value.dechallenge}
          onSelect={(v) => onChange({ ...value, dechallenge: v })}
          options={[
            { id: 'improved_after_stopping', label: tr('Yes, it got better', 'हाँ, आराम मिला') },
            { id: 'no_change', label: tr('No, it stayed the same', 'नहीं, वैसा ही रहा') },
            { id: 'not_stopped', label: tr('I am still taking it', 'मैं अभी भी ले रहा/रही हूँ') },
            { id: 'unsure', label: tr('Not sure', 'पता नहीं') },
          ]}
        />
      </Question>

      <Question number={3} title={tr('How bad is it?', 'परेशानी कितनी है?')}>
        <ChoiceGroup
          selected={value.patient_intensity}
          onSelect={(v) => onChange({ ...value, patient_intensity: v })}
          options={[
            { id: 'mild', label: tr('Mild: I can carry on as usual', 'हल्की: रोज़ का काम कर पा रहे हैं') },
            { id: 'moderate', label: tr('Moderate: it gets in the way of my day', 'मध्यम: रोज़ के काम में दिक़्क़त होती है') },
            { id: 'severe', label: tr('Severe: I cannot do my usual work', 'गंभीर: रोज़ का काम नहीं कर पा रहे') },
          ]}
        />
      </Question>

      <Question number={4} title={tr('Did you have to go to a hospital or emergency room for this?', 'क्या इसके लिए अस्पताल या इमरजेंसी जाना पड़ा?')}>
        <ChoiceGroup
          selected={value.serious_outcome_status}
          onSelect={(v) => onChange({ ...value, serious_outcome_status: v })}
          options={[
            { id: 'no', label: tr('No', 'नहीं') },
            { id: 'yes', label: tr('Yes', 'हाँ') },
            { id: 'unknown', label: tr('Prefer not to say', 'नहीं बताना चाहते') },
          ]}
        />
      </Question>

      <Question number={5} title={tr('Do you take any other medicines or supplements regularly?', 'क्या आप कोई और दवा या सप्लीमेंट नियमित लेते हैं?')}>
        <ChoiceGroup
          selected={value.concurrent_meds_flag}
          onSelect={(v) => onChange({ ...value, concurrent_meds_flag: v })}
          options={[
            { id: 'none', label: tr('No', 'नहीं') },
            { id: 'other_meds', label: tr('Yes, ones not listed above', 'हाँ, जो ऊपर सूची में नहीं हैं') },
            { id: 'unsure', label: tr('Not sure', 'पता नहीं') },
          ]}
        />
      </Question>

      <Question
        number={6}
        title={tr('Have you ever had any of these?', 'क्या आपको कभी इनमें से कुछ हुआ है?')}
        hint={tr(
          'Tick all that apply. Some medicines need extra care with these illnesses.',
          'जो भी लागू हों, सब पर निशान लगाएँ। इन बीमारियों में कुछ दवाओं के साथ ख़ास सावधानी चाहिए।'
        )}
      >
        <div className="grid gap-2.5 sm:grid-cols-2">
          {CONDITIONS.map((c) => {
            const active = value.medical_history.includes(c.code)
            const suggested = suggestedHistory.includes(c.code)
            return (
              <button
                key={c.code}
                type="button"
                role="checkbox"
                aria-checked={active}
                onClick={() => toggleCondition(c.code)}
                className={`${chipClass(active)} w-full justify-start`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${
                    active ? 'border-[#0F766E] bg-[#0F766E] text-white' : 'border-slate-400 bg-white'
                  }`}
                >
                  {active && <Check className="h-4 w-4" />}
                </span>
                <span>
                  <span className="block">{conditionLabel(c.code)}</span>
                  {suggested && (
                    <span className="mt-0.5 block text-sm font-normal text-[#0B5E58]">
                      {tr('You mentioned this', 'आपने इसका ज़िक्र किया')}
                    </span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </Question>

      <div className="space-y-4 border-t border-slate-200 pt-6">
        <Question number={7} title={tr('Age of the person with the problem', 'जिसे परेशानी है, उसकी उम्र')}>
          <ChoiceGroup
            selected={value.age_group}
            onSelect={(v) => onChange({ ...value, age_group: v })}
            options={[
              { id: '0-12', label: tr('Under 13', '13 से कम') },
              { id: '13-25', label: tr('13 to 25', '13 से 25') },
              { id: '26-45', label: tr('26 to 45', '26 से 45') },
              { id: '46-64', label: tr('46 to 64', '46 से 64') },
              { id: '65+', label: tr('65 or older', '65 या ज़्यादा') },
            ]}
          />
        </Question>

        <Question
          number={8}
          title={tr('Sex of the person with the problem', 'जिसे परेशानी है, उसका लिंग')}
          hint={tr('Optional — some side effects differ by sex.', 'वैकल्पिक — कुछ साइड इफ़ेक्ट लिंग के हिसाब से अलग हो सकते हैं।')}
        >
          <ChoiceGroup
            selected={value.sex}
            onSelect={(v) => onChange({ ...value, sex: v })}
            options={[
              { id: 'female', label: tr('Female', 'महिला') },
              { id: 'male', label: tr('Male', 'पुरुष') },
              { id: 'other', label: tr('Other', 'अन्य') },
              { id: 'unknown', label: tr('Prefer not to say', 'नहीं बताना चाहते') },
            ]}
          />
        </Question>

        <PlacePicker value={value} onChange={onChange} />
        <p className="text-xs text-slate-600 sm:text-sm">
          {tr(
            'We ask for age, sex and place only to see where and in whom medicine problems happen. We never ask your name.',
            'उम्र, लिंग और जगह हम सिर्फ़ यह देखने के लिए पूछते हैं कि दवा से परेशानियाँ कहाँ और किन लोगों में हो रही हैं। हम कभी आपका नाम नहीं पूछते।'
          )}
        </p>
      </div>
    </section>
  )
}
