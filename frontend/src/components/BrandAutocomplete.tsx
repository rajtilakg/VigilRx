import React, { useEffect, useState } from 'react'
import { CheckCircle2, Plus, Search, X } from 'lucide-react'
import { api, DrugIdentityResult, DrugSearchCandidate } from '../lib/api'
import { StatusBadge } from './StatusBadge'
import { ROLE_LABEL } from '../lib/plainLanguage'
import { errorText, tr } from '../lib/lang'

export interface SelectedMedicineEntry {
  brand_input: string
  dose_text: string
  identity: DrugIdentityResult
  confirmed_by_user: boolean
  medicine_role: 'suspected' | 'concomitant' | 'previous'
}

interface BrandAutocompleteProps {
  selected: SelectedMedicineEntry[]
  onAdd: (entry: SelectedMedicineEntry) => void
  onRemove: (idx: number) => void
  onUpdateDose: (idx: number, dose: string) => void
  onToggleConfirm: (idx: number, confirmed: boolean) => void
  onChangeRole: (idx: number, role: 'suspected' | 'concomitant' | 'previous') => void
}

// Shown only when the person needs to act; a clean match needs no label.
const confidenceLabel = (c: DrugIdentityResult['identity_confidence']): string | null =>
  c === 'fuzzy_confirm_required'
    ? tr('Please check the name', 'नाम जाँच लें')
    : c === 'unresolved'
      ? tr('Not found', 'नहीं मिली')
      : null

export const BrandAutocomplete: React.FC<BrandAutocompleteProps> = ({
  selected,
  onAdd,
  onRemove,
  onUpdateDose,
  onToggleConfirm,
  onChangeRole,
}) => {
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<DrugSearchCandidate[]>([])
  const [open, setOpen] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [lookupError, setLookupError] = useState<unknown>(null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setCandidates([])
      return
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.searchDrugs(q)
        setCandidates(res)
        setOpen(true)
      } catch {
        setCandidates([])
      }
    }, 140)
    return () => clearTimeout(timer)
  }, [query])

  const handleSelectCandidate = (cand: DrugSearchCandidate) => {
    setLookupError(null)
    // Candidate from catalogue search already carries exact identity + salts: build locally (0 ms, no extra round-trip).
    const identity: DrugIdentityResult = {
      query: cand.name,
      resolved_brand: cand.name,
      manufacturer: cand.manufacturer,
      pack_size: cand.pack_size,
      is_discontinued: cand.is_discontinued,
      identity_confidence: cand.source === 'legacy_indian_supplement' ? 'legacy_supplement' : 'exact_catalogue',
      confidence_score: cand.source === 'legacy_indian_supplement' ? 0.98 : 1.0,
      needs_confirmation: false,
      resolution_source:
        cand.source === 'legacy_indian_supplement'
          ? 'Curated Indian OTC / Legacy Supplement'
          : 'Indian Medicine Catalogue (253k)',
      salts: cand.salts,
    }
    const defaultDose = cand.salts.map((s) => s.strength).filter(Boolean).join(' + ')
    onAdd({
      brand_input: cand.name,
      dose_text: defaultDose,
      identity,
      confirmed_by_user: true,
      medicine_role: 'suspected',
    })
    setQuery('')
    setCandidates([])
    setOpen(false)
  }

  const handleResolveManual = async () => {
    const q = query.trim()
    if (!q) return
    setResolving(true)
    setLookupError(null)
    try {
      const identity = await api.resolveDrug(q)
      const defaultDose = identity.salts.map((s) => s.strength).filter(Boolean).join(' + ')
      onAdd({
        brand_input: q,
        dose_text: defaultDose,
        identity,
        confirmed_by_user: !identity.needs_confirmation,
        medicine_role: 'suspected',
      })
      setQuery('')
      setCandidates([])
      setOpen(false)
    } catch (err) {
      setLookupError(err ?? new Error(''))
    } finally {
      setResolving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => candidates.length > 0 && setOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleResolveManual()
                }
              }}
              aria-label={tr('Medicine name', 'दवा का नाम')}
              placeholder={tr('Name on the strip, e.g. Dolo 650', 'पत्ती पर छपा नाम, जैसे Dolo 650')}
              className="w-full min-h-12 rounded-xl border-2 border-slate-300 bg-white pl-11 pr-4 text-slate-900 placeholder:text-slate-500 focus:border-[#0F766E] focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={!query.trim() || resolving}
            onClick={handleResolveManual}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="h-5 w-5" />
            <span>{resolving ? tr('Finding…', 'ढूँढ रहे हैं…') : tr('Add', 'जोड़ें')}</span>
          </button>
        </div>

        {lookupError != null && (
          <p className="mt-2 text-red-800" role="alert">
            {errorText(lookupError, 'We could not look up that medicine. Please try again.', 'यह दवा खोजी नहीं जा सकी। फिर कोशिश करें।')}
          </p>
        )}

        {open && candidates.length > 0 && (
          <div className="absolute z-20 mt-1.5 max-h-80 w-full overflow-y-auto rounded-xl border border-slate-300 bg-white shadow-lg">
            {candidates.map((c) => (
              <button
                key={`${c.id}-${c.name}`}
                type="button"
                onClick={() => handleSelectCandidate(c)}
                className="flex w-full items-start justify-between gap-4 border-b border-slate-100 px-4 py-3 text-left last:border-b-0 hover:bg-slate-50 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">{c.name}</div>
                  <div className="mt-0.5 text-slate-700">
                    {c.salts.length
                      ? c.salts
                          .map((s) => `${s.display_name}${s.strength ? ` (${s.strength})` : ''}`)
                          .join(' + ')
                      : tr('Ingredients not known', 'सामग्री पता नहीं')}
                  </div>
                  {c.manufacturer && (
                    <div className="mt-0.5 text-sm text-slate-600">{c.manufacturer}</div>
                  )}
                </div>
                {c.is_discontinued && <StatusBadge tone="ochre">{tr('Discontinued', 'बंद हो चुकी')}</StatusBadge>}
              </button>
            ))}
          </div>
        )}
      </div>

      {selected.length > 0 && (
        <div className="space-y-3">
          {selected.map((item, idx) => (
            <div
              key={`${item.identity.resolved_brand}-${idx}`}
              className="rounded-xl border border-slate-300 bg-white p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-semibold text-slate-900">
                      {item.identity.resolved_brand}
                    </span>
                    {confidenceLabel(item.identity.identity_confidence) && !item.confirmed_by_user && (
                      <StatusBadge tone={item.identity.identity_confidence === 'unresolved' ? 'crimson' : 'ochre'}>
                        {confidenceLabel(item.identity.identity_confidence)}
                      </StatusBadge>
                    )}
                  </div>
                  {item.identity.salts.length > 0 && <div className="text-slate-600">{tr('Contains:', 'इसमें है:')}</div>}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {item.identity.salts.length > 0 ? (
                      item.identity.salts.map((s, sIdx) => (
                        <span
                          key={sIdx}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-slate-800"
                        >
                          <CheckCircle2 className="h-4 w-4 text-[#0F766E]" />
                          <span className="font-medium">{s.display_name}</span>
                          {s.strength && (
                            <span className="font-mono-num text-slate-600">{s.strength}</span>
                          )}
                          {s.bridge_applied && (
                            <span className="text-slate-600">
                              ({tr('also called', 'दूसरा नाम')} {s.usan_name})
                            </span>
                          )}
                        </span>
                      ))
                    ) : (
                      <span className="font-medium text-[#B91C1C]">
                        {tr(
                          'We could not find this medicine. Remove it and try the name printed on the strip.',
                          'यह दवा नहीं मिली। इसे हटाकर पत्ती पर छपा नाम आज़माएँ।'
                        )}
                      </span>
                    )}
                  </div>
                  {item.identity.identity_confidence !== 'unresolved' &&
                    item.identity.needs_confirmation && (
                      <label className="mt-2 flex min-h-12 items-center gap-3 rounded-xl bg-amber-50 px-3 font-medium text-amber-950 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.confirmed_by_user}
                          onChange={(e) => onToggleConfirm(idx, e.target.checked)}
                          className="h-5 w-5 rounded border-amber-500 accent-[#0F766E]"
                        />
                        <span>{tr('Yes, this is the medicine I took', 'हाँ, मैंने यही दवा ली थी')}</span>
                      </label>
                    )}
                </div>

                <div className="flex w-full items-center gap-2 sm:w-auto">
                  <select
                    value={item.medicine_role}
                    onChange={(e) =>
                      onChangeRole(
                        idx,
                        e.target.value as SelectedMedicineEntry['medicine_role']
                      )
                    }
                    aria-label={tr('Is this the medicine you think caused it?', 'क्या आपको लगता है यही दवा वजह है?')}
                    className="min-h-12 min-w-0 flex-1 rounded-xl border-2 border-slate-300 bg-white px-3 text-slate-900 focus:border-[#0F766E] focus:outline-none sm:flex-none"
                  >
                    <option value="suspected">{ROLE_LABEL.suspected}</option>
                    <option value="concomitant">{ROLE_LABEL.concomitant}</option>
                    <option value="previous">{ROLE_LABEL.previous}</option>
                  </select>
                  <input
                    type="text"
                    value={item.dose_text}
                    onChange={(e) => onUpdateDose(idx, e.target.value)}
                    aria-label={tr('Dose', 'खुराक')}
                    placeholder={tr('Dose, e.g. 650 mg', 'खुराक, जैसे 650 mg')}
                    className="min-h-12 w-28 shrink-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-slate-900 placeholder:text-slate-500 focus:border-[#0F766E] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => onRemove(idx)}
                    aria-label={tr('Remove medicine', 'दवा हटाएँ')}
                    className="flex h-12 w-12 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
