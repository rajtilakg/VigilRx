import React, { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Search } from 'lucide-react'
import { api, DrugProfile, DrugSearchCandidate, FrequencyBand, SaltProfile } from '../lib/api'
import { conditionLabel, listWords, plainSymptom } from '../lib/plainLanguage'
import { errorText, getLang, num, tr } from '../lib/lang'

const QUICK_PICKS = ['Dolo 650', 'Combiflam', 'Pan-D', 'Brufen 400', 'Augmentin 625', 'Glycomet']

const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-8'

// How often, in words a patient can picture.
const BAND_GROUPS: { band: FrequencyBand; title: [string, string]; sub: [string, string] }[] = [
  { band: 'very common', title: ['Very common', 'बहुत आम'], sub: ['More than 1 in 10 people', 'हर 10 में से 1 से ज़्यादा लोगों को'] },
  { band: 'common', title: ['Common', 'आम'], sub: ['Up to 1 in 10 people', 'हर 10 में से 1 तक लोगों को'] },
  { band: 'uncommon', title: ['Uncommon', 'कम आम'], sub: ['Up to 1 in 100 people', 'हर 100 में से 1 तक लोगों को'] },
  { band: 'rare', title: ['Rare', 'दुर्लभ'], sub: ['Up to 1 in 1,000 people', 'हर 1,000 में से 1 तक लोगों को'] },
  { band: 'very rare', title: ['Very rare', 'बहुत दुर्लभ'], sub: ['Up to 1 in 10,000 people', 'हर 10,000 में से 1 तक लोगों को'] },
  {
    band: 'postmarketing',
    title: ['Reported after the medicine went on sale', 'दवा बाज़ार में आने के बाद बताए गए'],
    sub: ['How often is not known', 'कितनी बार होता है, पता नहीं'],
  },
  { band: 'unknown', title: ['Also listed', 'ये भी दर्ज हैं'], sub: ['How often is not known', 'कितनी बार होता है, पता नहीं'] },
]
const SHOW_FIRST = 8

function strengthText(p: DrugProfile): string {
  return p.identity.salts
    .map((s) => `${s.display_name}${s.strength ? ` ${s.strength}` : ''}`)
    .join(' + ')
}

const SideEffectGroup: React.FC<{ title: string; sub: string; items: string[] }> = ({ title, sub, items }) => {
  const [open, setOpen] = useState(false)
  const shown = open ? items : items.slice(0, SHOW_FIRST)
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h4 className="text-lg font-semibold text-slate-900">{title}</h4>
        <span className="text-slate-600">{sub}</span>
      </div>
      <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {shown.map((pt) => {
          const plain = plainSymptom(pt)
          return (
            <li key={pt} className="text-slate-800">
              {plain}
              {plain !== pt && <span className="text-slate-500"> ({pt})</span>}
            </li>
          )
        })}
      </ul>
      {items.length > SHOW_FIRST && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
        >
          {open ? tr('Show fewer', 'कम दिखाएँ') : tr(`Show all ${items.length}`, `सभी ${items.length} दिखाएँ`)}
        </button>
      )}
    </div>
  )
}

const IngredientSideEffects: React.FC<{ sp: SaltProfile; multi: boolean }> = ({ sp, multi }) => {
  const name = sp.salt.display_name
  const heading = multi
    ? tr(`Side effects of ${name.toLowerCase()}`, `${name} के साइड इफ़ेक्ट`)
    : tr('Side effects', 'साइड इफ़ेक्ट')
  if (!sp.drug_in_sider || sp.sider_reactions.length === 0) {
    return (
      <section className={`${card} space-y-2`}>
        <h3 className="text-xl font-semibold text-slate-900">{heading}</h3>
        <p className="text-slate-700">
          {tr(
            `We do not have a side-effect list for ${name.toLowerCase()}. Ask your doctor or pharmacist, or read the leaflet in the box.`,
            `हमारे पास ${name} के साइड इफ़ेक्ट की सूची नहीं है। डॉक्टर या फ़ार्मासिस्ट से पूछें, या डिब्बे में रखा पर्चा पढ़ें।`
          )}
        </p>
      </section>
    )
  }
  const felt = sp.sider_reactions.filter((r) => r.kind !== 'test')
  const tests = sp.sider_reactions.filter((r) => r.kind === 'test' && r.band !== 'unknown').map((r) => r.meddra_pt)
  const groups = BAND_GROUPS.map((g) => ({
    ...g,
    items: felt.filter((r) => r.band === g.band).map((r) => r.meddra_pt),
  })).filter((g) => g.items.length > 0)
  const known = groups.filter((g) => g.band !== 'unknown' && g.band !== 'postmarketing')
  const rest = groups.filter((g) => g.band === 'unknown' || g.band === 'postmarketing')
  return (
    <section className={`${card} space-y-6`}>
      <h3 className="text-xl font-semibold text-slate-900">{heading}</h3>
      {known.map((g) => (
        <SideEffectGroup key={g.band} title={tr(...g.title)} sub={tr(...g.sub)} items={g.items} />
      ))}
      {tests.length > 0 && (
        <details className="group border-t border-slate-200 pt-4">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[#0F766E]">
            {tr('Changes that only show up in blood or other tests', 'बदलाव जो सिर्फ़ खून या दूसरी जाँचों में दिखते हैं')}
          </summary>
          <div className="mt-4">
            <SideEffectGroup
              title={tr('Test results', 'जाँच के नतीजे')}
              sub={tr('Your doctor checks these', 'इन्हें आपके डॉक्टर जाँचते हैं')}
              items={tests}
            />
          </div>
        </details>
      )}
      {rest.length > 0 && (
        <details className="group border-t border-slate-200 pt-4">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[#0F766E]">
            {tr('More side effects where we do not know how often they happen', 'और साइड इफ़ेक्ट, जिनके बारे में पता नहीं कि कितनी बार होते हैं')}
          </summary>
          <div className="mt-4 space-y-6">
            {rest.map((g) => (
              <SideEffectGroup key={g.band} title={tr(...g.title)} sub={tr(...g.sub)} items={g.items} />
            ))}
          </div>
        </details>
      )}
    </section>
  )
}

export const DrugLookupPage: React.FC<{ onReport?: (brand: string) => void }> = ({ onReport }) => {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<DrugSearchCandidate[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [result, setResult] = useState<DrugProfile | null>(null)
  const [searched, setSearched] = useState('')
  const skipSearch = useRef(false)

  useEffect(() => {
    const q = query.trim()
    if (skipSearch.current || q.length < 2) {
      skipSearch.current = false
      setSuggestions([])
      return
    }
    const t = setTimeout(async () => {
      try {
        setSuggestions(await api.searchDrugs(q))
      } catch {
        setSuggestions([])
      }
    }, 200)
    return () => clearTimeout(t)
  }, [query])

  const lookup = async (name?: string) => {
    const q = (name ?? query).trim()
    if (!q) return
    if (name) {
      skipSearch.current = true
      setQuery(name)
    }
    setShowSuggestions(false)
    setSuggestions([])
    setLoading(true)
    setError(null)
    setSearched(q)
    try {
      setResult(await api.getDrugProfile(q))
    } catch (err) {
      setResult(null)
      setError(err ?? new Error(''))
    } finally {
      setLoading(false)
    }
  }

  const found = result && result.identity.identity_confidence !== 'unresolved' && result.identity.salts.length > 0
  const multi = (result?.salt_profiles.length ?? 0) > 1

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
      <div className="space-y-3">
        <h1 className="text-xl font-bold text-slate-900 sm:text-3xl">{tr('Look up a medicine', 'दवा खोजें')}</h1>
        <p className="text-sm text-slate-700 sm:text-lg">
          {tr(
            'Type the name on the strip or box. We will show what is in it, its side effects, and who should take extra care with it.',
            'पत्ती या डिब्बे पर छपा नाम लिखें। हम बताएँगे कि इसमें क्या है, इसके साइड इफ़ेक्ट, और किन लोगों को इसके साथ ख़ास सावधानी रखनी चाहिए।'
          )}
        </p>
      </div>

      <section className={`${card} space-y-4`}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            lookup()
          }}
          className="space-y-3"
        >
          <label htmlFor="medicine-name" className="block text-lg font-semibold text-slate-900">
            {tr('Medicine name', 'दवा का नाम')}
          </label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 sm:left-4 sm:h-5 sm:w-5" />
              <input
                id="medicine-name"
                type="text"
                autoComplete="off"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setShowSuggestions(true)
                }}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                placeholder={tr('For example: Dolo 650', 'जैसे: Dolo 650')}
                className="min-h-11 w-full rounded-xl border-2 border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-[#0F766E] focus:outline-none sm:min-h-12 sm:pl-12 sm:pr-4 sm:text-base"
              />
              {showSuggestions && suggestions.length > 0 && (
                <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                  {suggestions.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => lookup(c.name)}
                        className="block min-h-12 w-full px-4 py-2.5 text-left hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="block font-medium text-slate-900">{c.name}</span>
                        <span className="block text-slate-600">
                          {c.salts.map((s) => s.display_name).join(' + ')}
                          {c.is_discontinued ? tr(' · no longer made', ' · अब नहीं बनती') : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="min-h-11 shrink-0 rounded-xl bg-[#0F766E] px-3.5 text-sm font-semibold text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer sm:min-h-12 sm:px-5 sm:text-base"
            >
              {loading ? tr('Looking…', 'खोज रहे हैं…') : tr('Look up', 'खोजें')}
            </button>
          </div>
        </form>
        <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <span className="shrink-0 text-xs text-slate-700 sm:text-sm">{tr('Try:', 'आज़माएँ:')}</span>
          {QUICK_PICKS.map((pick) => (
            <button
              key={pick}
              type="button"
              onClick={() => lookup(pick)}
              className="shrink-0 whitespace-nowrap min-h-9 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs text-slate-800 hover:bg-slate-100 cursor-pointer sm:min-h-11 sm:px-3.5 sm:text-sm"
            >
              {pick}
            </button>
          ))}
        </div>
      </section>

      {error != null && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900" role="alert">
          {errorText(error, 'We could not look this up right now. Please try again.', 'अभी यह खोजा नहीं जा सका। फिर कोशिश करें।')}
        </div>
      )}

      {result && !found && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-xl font-semibold text-slate-900">
            {tr(`We could not find “${searched}”`, `“${searched}” नहीं मिली`)}
          </h2>
          <p className="text-slate-700">
            {tr(
              'Check the spelling on the strip or box. You can also type the name of the medicine inside it, which is printed under the brand name (for example, paracetamol).',
              'पत्ती या डिब्बे पर स्पेलिंग जाँचें। आप अंदर की दवा का नाम भी लिख सकते हैं, जो ब्रांड नाम के नीचे छपा होता है (जैसे paracetamol)।'
            )}
          </p>
        </section>
      )}

      {result && found && (
        <div className="space-y-6">
          <section className={`${card} space-y-4`}>
            {(result.ai_spelling_suggestion || result.identity.needs_confirmation) && (
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-amber-950">
                {getLang() === 'hi' ? (
                  <>
                    “{searched}” ठीक इसी नाम से नहीं मिली। हमें लगता है आपका मतलब{' '}
                    <span className="font-semibold">{result.identity.resolved_brand}</span> था। अगर यह सही नहीं है, तो
                    पत्ती पर स्पेलिंग जाँचें।
                  </>
                ) : (
                  <>
                    We could not find “{searched}” exactly. We think you meant{' '}
                    <span className="font-semibold">{result.identity.resolved_brand}</span>. If that is not right, check
                    the spelling on the strip.
                  </>
                )}
              </p>
            )}
            <div>
              <h2 className="text-2xl font-bold text-slate-900">{result.identity.resolved_brand}</h2>
              <p className="mt-1 text-lg text-slate-800">
                <span className="text-slate-600">{tr('Contains:', 'इसमें है:')} </span>
                {strengthText(result)}
              </p>
              {result.identity.manufacturer && (
                <p className="mt-1 text-slate-600">
                  {tr('Made by', 'बनाने वाली कंपनी:')} {result.identity.manufacturer}
                </p>
              )}
              {result.identity.is_discontinued && (
                <p className="mt-1 text-slate-600">
                  {tr(
                    'This product is no longer made, but the medicine inside it may be.',
                    'यह उत्पाद अब नहीं बनता, लेकिन इसके अंदर की दवा बन सकती है।'
                  )}
                </p>
              )}
            </div>
            {onReport && (
              <button
                type="button"
                onClick={() => onReport(result.identity.resolved_brand)}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-[#0F766E] px-4 font-semibold text-[#0F766E] hover:bg-teal-50 cursor-pointer"
              >
                {tr('Had a problem after taking it? Report it', 'इसे लेने के बाद परेशानी हुई? बताएँ')}
                <ArrowRight className="h-5 w-5" />
              </button>
            )}
          </section>

          {(result.cautions ?? []).length > 0 && (
            <section className="space-y-4 rounded-2xl border border-orange-300 border-l-8 border-l-orange-600 bg-orange-50 p-4 sm:p-8">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-1 h-6 w-6 shrink-0 text-orange-700" />
                <div>
                  <h3 className="text-xl font-semibold text-orange-950">
                    {tr('Take extra care if you have', 'अगर आपको ये हैं, तो ख़ास सावधानी रखें')}
                  </h3>
                  <p className="mt-1 text-orange-950">
                    {tr(
                      'Talk to a doctor before taking it if any of these apply to you.',
                      'इनमें से कुछ भी आप पर लागू हो, तो लेने से पहले डॉक्टर से बात करें।'
                    )}
                  </p>
                </div>
              </div>
              <ul className="space-y-4">
                {result.cautions!.map((c) => (
                  <li key={c.rule_id} className="rounded-xl bg-white p-4">
                    <div className="text-lg font-semibold text-slate-900">
                      {getLang() === 'hi'
                        ? c.condition_label_hi || conditionLabel(c.condition)
                        : c.condition_label.charAt(0).toUpperCase() + c.condition_label.slice(1)}
                    </div>
                    <p className="mt-1 text-slate-800">{tr(c.why, c.why_hi || c.why)}</p>
                    {c.go_now_if.length > 0 && (
                      <p className="mt-2 text-red-900">
                        {getLang() === 'hi' ? (
                          <>
                            <span className="font-semibold">इनमें से कुछ भी दिखे तो तुरंत डॉक्टरी मदद लें: </span>
                            {listWords(c.go_now_if_hi?.length ? c.go_now_if_hi : c.go_now_if)}।
                          </>
                        ) : (
                          <>
                            <span className="font-semibold">Get medical help at once if you notice </span>
                            {listWords(c.go_now_if)}.
                          </>
                        )}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {result.salt_profiles.map((sp) => (
            <IngredientSideEffects key={sp.salt.canonical_inn} sp={sp} multi={multi} />
          ))}

          <p className="text-slate-600">
            {tr(
              'These lists come from medicine labels used in the US and Europe (SIDER 4.1, 2015). They can include effects seen with other forms of the medicine, like injections, and they do not list every possible side effect. Your doctor or pharmacist can tell you more.',
              'ये सूचियाँ US और यूरोप के दवा लेबलों से ली गई हैं (SIDER 4.1, 2015)। इनमें दवा के दूसरे रूपों (जैसे इंजेक्शन) के असर भी हो सकते हैं, और इनमें हर संभव साइड इफ़ेक्ट नहीं है। आपके डॉक्टर या फ़ार्मासिस्ट ज़्यादा बता सकते हैं।'
            )}
          </p>

          <details className={`${card} group`}>
            <summary className="flex min-h-11 cursor-pointer items-center text-lg font-semibold text-slate-900">
              {tr('For doctors and pharmacists', 'डॉक्टरों और फ़ार्मासिस्टों के लिए')}
            </summary>
            <div className="mt-4 space-y-6">
              {result.salt_profiles.map((sp) => (
                <div key={sp.salt.canonical_inn} className="space-y-3">
                  <h4 className="font-semibold text-slate-900">
                    {sp.salt.display_name}
                    <span className="font-normal text-slate-600">
                      {' '}
                      · INN {sp.salt.canonical_inn}
                      {sp.salt.usan_name && sp.salt.usan_name !== sp.salt.canonical_inn ? ` · USAN ${sp.salt.usan_name}` : ''}
                    </span>
                  </h4>
                  {sp.sider_reactions.some((r) => r.band !== 'unknown') && (
                    <div>
                      <div className="text-slate-700">{tr('SIDER 4.1 frequencies', 'SIDER 4.1 में आवृत्ति')}</div>
                      <ul className="mt-1 divide-y divide-slate-100 border-y border-slate-200">
                        {sp.sider_reactions
                          .filter((r) => r.band !== 'unknown')
                          .map((r) => (
                            <li key={r.meddra_pt} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                              <span className="text-slate-900">{r.meddra_pt}</span>
                              <span className="text-slate-600">{r.frequency}</span>
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}
                  <div>
                    <div className="text-slate-700">
                      {tr('Most reported in US FAERS', 'US FAERS में सबसे ज़्यादा बताए गए')}
                      {sp.us_faers_retrieved_at ? tr(` (retrieved ${sp.us_faers_retrieved_at})`, ` (${sp.us_faers_retrieved_at} को लिया गया)`) : ''}
                    </div>
                    {sp.us_faers_top_reactions.length > 0 ? (
                      <ul className="mt-1 divide-y divide-slate-100 border-y border-slate-200">
                        {sp.us_faers_top_reactions.map((f) => (
                          <li key={f.meddra_pt} className="flex justify-between gap-4 py-1.5">
                            <span className="text-slate-900">{f.meddra_pt}</span>
                            <span className="text-slate-600">
                              {num(Number(f.count))} {tr('reports', 'रिपोर्टें')}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-slate-600">
                        {sp.is_non_us_marketed
                          ? tr('Not sold in the US, so there are no FAERS reports.', 'US में नहीं बिकती, इसलिए FAERS रिपोर्टें नहीं हैं।')
                          : sp.us_faers_unavailable
                            ? tr('The openFDA service could not be reached.', 'openFDA सेवा से संपर्क नहीं हो सका।')
                            : tr('No FAERS counts returned.', 'FAERS से कोई गिनती नहीं मिली।')}
                      </p>
                    )}
                    <p className="mt-1 text-slate-600">
                      {tr(
                        'FAERS counts are spontaneous reports, not rates or unique patients.',
                        'FAERS की गिनती अपने-आप भेजी गई रिपोर्टों की है, दर या अलग-अलग मरीज़ों की नहीं।'
                      )}
                    </p>
                  </div>
                  {sp.openfda_label_excerpt && (
                    <div>
                      <div className="text-slate-700">
                        {tr('US label excerpt', 'US लेबल से अंश (अंग्रेज़ी में, जैसा लिखा है)')}
                      </div>
                      <p className="mt-1 text-slate-800" lang="en">
                        {sp.openfda_label_excerpt}…
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </details>
        </div>
      )}
    </div>
  )
}
