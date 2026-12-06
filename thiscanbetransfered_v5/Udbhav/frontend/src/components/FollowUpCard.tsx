import React, { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { api, type ConditionCode, type PlaceList } from '../lib/api'
import { CONDITIONS } from '../lib/plainLanguage'

export interface FollowUpState {
  onset_timing: 'within_hours' | '1_to_7_days' | 'over_7_days' | 'before_drug' | 'unsure'
  dechallenge: 'improved_after_stopping' | 'no_change' | 'not_stopped' | 'unsure'
  concurrent_meds_flag: 'none' | 'other_meds' | 'unsure'
  patient_intensity: 'mild' | 'moderate' | 'severe'
  serious_outcome_status: 'yes' | 'no' | 'unknown'
  age_group: '' | '0-12' | '13-25' | '26-45' | '46-64' | '65+'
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
  `inline-flex min-h-12 items-center gap-2 rounded-xl border-2 px-4 py-2 text-left font-medium transition-colors cursor-pointer ${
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
  <fieldset className="space-y-3">
    <legend className="text-lg font-semibold text-slate-900">
      <span className="mr-2 text-slate-500">{number}.</span>
      {title}
    </legend>
    {hint && <p className="-mt-1 text-slate-600">{hint}</p>}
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
    return <p className="text-red-800">The list of places could not be loaded. Please reload the page.</p>
  }
  const towns = places?.states.find((s) => s.name === value.state)?.towns ?? []
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block">
        <span className="mb-1.5 block font-medium text-slate-900">State</span>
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
          <option value="">{places ? 'Choose your state' : 'Loading…'}</option>
          {places?.states.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1.5 block font-medium text-slate-900">Town or district</span>
        <select
          value={value.city}
          disabled={!value.state}
          onChange={(e) => onChange({ ...value, city: e.target.value })}
          autoComplete="address-level2"
          className={selectClass}
        >
          <option value="">{value.state ? 'Choose your town or nearest one' : 'Choose a state first'}</option>
          {towns.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          {value.state && places && <option value={places.other}>Other (not in this list)</option>}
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
    <section className="space-y-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">A few questions</h2>
        <p className="mt-1 text-slate-700">These help us and your doctor understand what happened.</p>
      </div>

      <Question number={1} title="When did the problem start?">
        <ChoiceGroup
          selected={value.onset_timing}
          onSelect={(v) => onChange({ ...value, onset_timing: v })}
          options={[
            { id: 'within_hours', label: 'A few hours after the medicine' },
            { id: '1_to_7_days', label: '1 to 7 days after' },
            { id: 'over_7_days', label: 'More than a week after' },
            { id: 'before_drug', label: 'Before I took the medicine' },
            { id: 'unsure', label: 'Not sure' },
          ]}
        />
      </Question>

      <Question number={2} title="Did it get better after you stopped or reduced the medicine?">
        <ChoiceGroup
          selected={value.dechallenge}
          onSelect={(v) => onChange({ ...value, dechallenge: v })}
          options={[
            { id: 'improved_after_stopping', label: 'Yes, it got better' },
            { id: 'no_change', label: 'No, it stayed the same' },
            { id: 'not_stopped', label: 'I am still taking it' },
            { id: 'unsure', label: 'Not sure' },
          ]}
        />
      </Question>

      <Question number={3} title="How bad is it?">
        <ChoiceGroup
          selected={value.patient_intensity}
          onSelect={(v) => onChange({ ...value, patient_intensity: v })}
          options={[
            { id: 'mild', label: 'Mild: I can carry on as usual' },
            { id: 'moderate', label: 'Moderate: it gets in the way of my day' },
            { id: 'severe', label: 'Severe: I cannot do my usual work' },
          ]}
        />
      </Question>

      <Question number={4} title="Did you have to go to a hospital or emergency room for this?">
        <ChoiceGroup
          selected={value.serious_outcome_status}
          onSelect={(v) => onChange({ ...value, serious_outcome_status: v })}
          options={[
            { id: 'no', label: 'No' },
            { id: 'yes', label: 'Yes' },
            { id: 'unknown', label: 'Prefer not to say' },
          ]}
        />
      </Question>

      <Question number={5} title="Do you take any other medicines or supplements regularly?">
        <ChoiceGroup
          selected={value.concurrent_meds_flag}
          onSelect={(v) => onChange({ ...value, concurrent_meds_flag: v })}
          options={[
            { id: 'none', label: 'No' },
            { id: 'other_meds', label: 'Yes, ones not listed above' },
            { id: 'unsure', label: 'Not sure' },
          ]}
        />
      </Question>

      <Question
        number={6}
        title="Have you ever had any of these?"
        hint="Tick all that apply. Some medicines need extra care with these illnesses."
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
                  <span className="block">{c.en}</span>
                  <span className="block font-normal text-slate-600" lang="hi">
                    {c.hi}
                  </span>
                  {suggested && (
                    <span className="mt-0.5 block text-sm font-normal text-[#0B5E58]">You mentioned this</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </Question>

      <div className="space-y-4 border-t border-slate-200 pt-6">
        <Question number={7} title="Age of the person with the problem">
          <ChoiceGroup
            selected={value.age_group}
            onSelect={(v) => onChange({ ...value, age_group: v })}
            options={[
              { id: '0-12', label: 'Under 13' },
              { id: '13-25', label: '13 to 25' },
              { id: '26-45', label: '26 to 45' },
              { id: '46-64', label: '46 to 64' },
              { id: '65+', label: '65 or older' },
            ]}
          />
        </Question>

        <PlacePicker value={value} onChange={onChange} />
        <p className="text-slate-600">
          We ask for age and place only to see where medicine problems are happening. We never ask your name.
        </p>
      </div>
    </section>
  )
}
