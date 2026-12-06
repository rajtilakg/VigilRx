import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, Info, Plus, Siren, Trash2 } from 'lucide-react'
import { api, DemoDataStatus, ObservatoryResponse, SignalRecord } from '../lib/api'
import { SignalDossierDrawer } from '../components/SignalDossierDrawer'
import { SignalForestPlot } from '../components/SignalForestPlot'
import { SignalHeatmapChart } from '../components/SignalHeatmapChart'
import { RankedSignalsTable } from '../components/RankedSignalsTable'
import { ageBandLabel, plainSymptom } from '../lib/plainLanguage'
import { PRIORITY_TEXT, STABILITY_TEXT, comparedWithOthers, inlineSalt, labelStatus, saltTitle } from '../lib/signalWords'
import { errorText, getLang, num, tr } from '../lib/lang'

const SignalVolcanoChart = lazy(() => import('../components/SignalVolcanoChart'))
const WeeklyTrendChart = lazy(() =>
  import('../components/TrendCharts').then((m) => ({ default: m.WeeklyTrendChart }))
)
const GeoTrendChart = lazy(() =>
  import('../components/TrendCharts').then((m) => ({ default: m.GeoTrendChart }))
)
const AgeTrendChart = lazy(() =>
  import('../components/TrendCharts').then((m) => ({ default: m.AgeTrendChart }))
)
const SexTrendChart = lazy(() =>
  import('../components/TrendCharts').then((m) => ({ default: m.SexTrendChart }))
)

type SignalView = 'list' | 'heatmap' | 'forest' | 'volcano' | 'table'
type PatternView = 'weekly' | 'city' | 'age' | 'sex'

const ChartFallback: React.FC = () => (
  <div className="flex h-[280px] items-center justify-center rounded-xl bg-slate-50 text-sm text-slate-500">
    {tr('Loading chart…', 'चार्ट लोड हो रहा है…')}
  </div>
)

const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-8'
const selectCls =
  'min-h-11 w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none sm:min-h-12 sm:text-base'
const SHOW_FIRST = 8

const Tile: React.FC<{ label: string; value: number; sub: string }> = ({ label, value, sub }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
    <div className="text-xs text-slate-700 sm:text-sm">{label}</div>
    <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums sm:text-3xl">{num(value)}</div>
    <div className="mt-1 text-xs text-slate-600 sm:text-sm">{sub}</div>
  </div>
)

const DEMO_KEY = 'vigilrx.demoData'

/** A short message in both languages, so it follows the EN | हिंदी switch after it was set. */
type Toast = { en: string; hi: string } | null

/** On/off switch (role="switch"), big enough to tap. */
const Switch: React.FC<{ on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }> = ({
  on,
  onChange,
  label,
  disabled,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!on)}
    className={`relative inline-flex h-9 w-16 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 cursor-pointer ${
      on ? 'bg-[#0F766E]' : 'bg-slate-300'
    }`}
  >
    <span
      className={`inline-block h-7 w-7 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-8' : 'translate-x-1'}`}
    />
  </button>
)

const SignalRow: React.FC<{ s: SignalRecord; onOpen: () => void }> = ({ s, onOpen }) => {
  const p = PRIORITY_TEXT[s.triage_priority]
  const status = labelStatus(s.expectedness_status)
  const stability = s.evidence_stability ? STABILITY_TEXT[s.evidence_stability] : null
  const hi = getLang() === 'hi'
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-4 py-4 text-left hover:bg-slate-50 cursor-pointer sm:px-2"
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-lg font-semibold text-slate-900">
            {plainSymptom(s.meddra_pt)}{' '}
            <span className="font-normal text-slate-700">
              {hi ? `· ${s.display_salt} के साथ` : `with ${inlineSalt(s.display_salt)}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-0.5 text-sm font-medium ${p.cls}`}>{p.label}</span>
            <span className={`rounded-full px-3 py-0.5 text-sm ${status.cls}`}>{status.label}</span>
            {s.evidence_stability === 'limited' && stability && (
              <span className={`rounded-full px-2.5 py-0.5 text-xs ${stability.cls}`}>{stability.label}</span>
            )}
          </div>
          <div className="text-slate-700">
            {num(s.report_count)} {tr('reports', 'रिपोर्टें')} · {comparedWithOthers(s.prr)}
            {s.top_city ? tr(` · most from ${s.top_city}`, ` · ज़्यादातर ${s.top_city} से`) : ''}
          </div>
        </div>
        <ChevronRight className="h-6 w-6 shrink-0 text-slate-500" />
      </button>
    </li>
  )
}

/** The dataset note under the expert table, rebuilt from the counts so it follows the language. */
function cohortNote(d: ObservatoryResponse): string {
  if (d.simulated_reports > 0)
    return tr(
      `Practice (made-up) data: ${num(d.simulated_reports)} practice reports and ${num(d.live_reports)} real reports in this view. The ratios show how the method works; they do not show real-world harm.`,
      `अभ्यास (नकली) डेटा: इस दृश्य में ${num(d.simulated_reports)} अभ्यास रिपोर्टें और ${num(d.live_reports)} असली रिपोर्टें। ये अनुपात सिर्फ़ तरीका दिखाते हैं; असली नुकसान नहीं।`
    )
  return tr(
    `Real reports only: ${num(d.live_reports)} in this view. Every signal needs review by a clinician.`,
    `सिर्फ़ असली रिपोर्टें: इस दृश्य में ${num(d.live_reports)}। हर संकेत की जाँच किसी डॉक्टर या विशेषज्ञ को करनी चाहिए।`
  )
}

export const ObservatoryPage: React.FC<{ liveFocus?: number; active?: boolean }> = ({ liveFocus = 0, active = true }) => {
  const [data, setData] = useState<ObservatoryResponse | null>(null)
  const [filters, setFilters] = useState<{ drugs: string[]; states: string[]; age_groups: string[] }>({
    drugs: [],
    states: [],
    age_groups: [],
  })

  // Demo switch: on = made-up practice reports only, off = real reports people filed.
  const [demo, setDemo] = useState<boolean>(() => !liveFocus && localStorage.getItem(DEMO_KEY) !== 'off')
  const [demoStatus, setDemoStatus] = useState<DemoDataStatus | null>(null)
  const cohort = demo ? 'simulated' : 'live'
  const [roleScope, setRoleScope] = useState<'suspected' | 'all'>('suspected')
  const [drugFilter, setDrugFilter] = useState('all')
  const [ageFilter, setAgeFilter] = useState('all')
  const [stateFilter, setStateFilter] = useState('all')
  const [showAll, setShowAll] = useState(false)
  const [signalView, setSignalView] = useState<SignalView>('list')
  const [patternView, setPatternView] = useState<PatternView>('weekly')

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<Toast>(null)
  const [selectedSignal, setSelectedSignal] = useState<SignalRecord | null>(null)
  // Only the newest request may update the page (a slow earlier one must not overwrite it).
  const requestSeq = useRef(0)
  const [dataCohort, setDataCohort] = useState<string | null>(null)

  // Opened from "View live reports" on a receipt: show real reports, no filters, and scroll to the totals.
  const [cameFromReport, setCameFromReport] = useState(liveFocus > 0)
  const summaryRef = useRef<HTMLDivElement | null>(null)
  const pendingScroll = useRef(liveFocus > 0)
  useEffect(() => {
    if (!liveFocus) return
    setDemo(false) // for this visit only; the saved choice is changed only by the switch itself
    setDrugFilter('all')
    setAgeFilter('all')
    setStateFilter('all')
    setCameFromReport(true)
    pendingScroll.current = true
  }, [liveFocus])

  const changeDemo = (on: boolean) => {
    try {
      localStorage.setItem(DEMO_KEY, on ? 'on' : 'off')
    } catch {
      // Private mode: the choice just isn't remembered.
    }
    setCameFromReport(false)
    setDemo(on)
  }

  const loadData = useCallback(async (opts?: { bypassCache?: boolean }) => {
    const seq = ++requestSeq.current
    const params = { cohort, drug: drugFilter, age_group: ageFilter, state: stateFilter, role_scope: roleScope }
    const cachedObs = opts?.bypassCache ? null : api.peekObservatory(params)
    const cachedFlt = opts?.bypassCache ? null : api.peekFilters(cohort, roleScope)
    if (cachedObs && cachedFlt) {
      setFilters(cachedFlt)
      setData(cachedObs)
      setDataCohort(cohort)
      setLoading(false)
      setLoadError(null)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const [obs, flt] = await Promise.all([
        api.getObservatory(params, opts),
        api.getFilters(cohort, roleScope, opts),
      ])
      if (seq !== requestSeq.current) return
      setFilters(flt)
      // A medicine or state picked for the other dataset may not exist in this one: go back to "All"
      // (which reloads with filters that match something) instead of showing an empty page.
      const drugGone = drugFilter !== 'all' && !flt.drugs.includes(drugFilter)
      const stateGone = stateFilter !== 'all' && !flt.states.includes(stateFilter)
      if (drugGone) setDrugFilter('all')
      if (stateGone) setStateFilter('all')
      if (drugGone || stateGone) return
      setData(obs)
      setDataCohort(cohort)
    } catch (err) {
      if (seq === requestSeq.current) setLoadError(err ?? new Error(''))
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [cohort, drugFilter, ageFilter, stateFilter, roleScope])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Coming back to this tab: reports filed meanwhile (e.g. from "Report a problem") show up.
  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current) {
      loadData()
      api
        .getDemoData()
        .then(setDemoStatus)
        .catch(() => undefined)
    }
    wasActive.current = active
  }, [active, loadData])

  useEffect(() => {
    if (!pendingScroll.current || loading || dataCohort !== 'live') return
    pendingScroll.current = false
    requestAnimationFrame(() => summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }, [loading, dataCohort, data])

  // Turning demo data on fills the practice set if there is none yet.
  useEffect(() => {
    setToast(null)
    let live = true
    ;(async () => {
      try {
        let st = await api.getDemoData()
        if (demo && st.practice_reports === 0 && st.controls_enabled) {
          setBusy(true)
          setToast({
            en: 'Creating practice data. This takes a few seconds…',
            hi: 'अभ्यास डेटा बन रहा है। इसमें कुछ सेकंड लगते हैं…',
          })
          st = await api.loadDemoData()
          setToast({
            en: `Created ${num(st.practice_reports)} practice reports.`,
            hi: `${num(st.practice_reports)} अभ्यास रिपोर्टें बन गईं।`,
          })
          if (live) await loadData()
        }
        if (live) setDemoStatus(st)
      } catch {
        if (live) setDemoStatus(null)
      } finally {
        if (live) setBusy(false)
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo])

  const runDemo = async (kind: 'add' | 'burst' | 'clear') => {
    if (
      kind === 'clear' &&
      !window.confirm(
        tr('Remove all practice reports? Real reports are kept.', 'सारी अभ्यास रिपोर्टें हटाएँ? असली रिपोर्टें बनी रहेंगी।')
      )
    )
      return
    setBusy(true)
    try {
      if (kind === 'add') {
        const res = await api.addDemoData(50)
        setToast({ en: `Added ${res.added} practice reports.`, hi: `${res.added} अभ्यास रिपोर्टें जोड़ी गईं।` })
        setDemoStatus(res)
      } else if (kind === 'burst') {
        const res = await api.simulateBurst()
        setToast({
          en: `Added ${res.inserted} reports of a made-up outbreak: ${res.brand} in ${res.location}.`,
          hi: `एक नकली प्रकोप की ${res.inserted} रिपोर्टें जोड़ी गईं: ${res.location} में ${res.brand}।`,
        })
        setDemoStatus(await api.getDemoData())
      } else {
        const res = await api.clearDemoData()
        setToast({
          en: `Removed ${num(res.removed)} practice reports. Switch demo data off and on to create them again.`,
          hi: `${num(res.removed)} अभ्यास रिपोर्टें हटाई गईं। दोबारा बनाने के लिए डेमो डेटा बंद करके फिर चालू करें।`,
        })
        setDemoStatus(res)
      }
      await loadData()
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      setToast(
        msg.includes('disabled')
          ? { en: 'Practice controls are switched off on this server.', hi: 'इस सर्वर पर अभ्यास डेटा के बटन बंद हैं।' }
          : { en: msg || 'That did not work.', hi: 'यह नहीं हो पाया। थोड़ी देर में फिर कोशिश करें।' }
      )
    } finally {
      setBusy(false)
    }
  }

  const filtersActive = drugFilter !== 'all' || ageFilter !== 'all' || stateFilter !== 'all'
  const clearFilters = () => {
    setDrugFilter('all')
    setAgeFilter('all')
    setStateFilter('all')
  }
  const signals = data?.signals ?? []
  const shownSignals = showAll ? signals : signals.slice(0, SHOW_FIRST)

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
      <div className="space-y-3">
        <h1 className="text-xl font-bold text-slate-900 sm:text-3xl">{tr('Safety trends', 'सुरक्षा रुझान')}</h1>
        <p className="text-sm text-slate-700 sm:text-lg">
          {tr(
            'What people across India report through VigilRx. We look for side effects that are reported more often with one medicine than with others, so that experts can check them.',
            'पूरे भारत से लोग VigilRx पर जो बताते हैं। हम ऐसे साइड इफ़ेक्ट ढूँढते हैं जो किसी एक दवा के साथ बाकी दवाओं से ज़्यादा बताए जाते हैं, ताकि विशेषज्ञ उनकी जाँच कर सकें।'
          )}
        </p>
      </div>

      {/* Demo switch */}
      <section
        className={`space-y-4 rounded-2xl border-2 p-4 sm:p-6 ${demo ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <h2 className="text-lg font-semibold text-slate-900">{tr('Demo data', 'डेमो डेटा')}</h2>
            <p className={demo ? 'text-amber-950' : 'text-slate-700'}>
              {demo
                ? tr(
                    `On: showing ${demoStatus ? num(demoStatus.practice_reports) + ' ' : ''}made-up practice reports. They do not describe real people.`,
                    `चालू: ${demoStatus ? num(demoStatus.practice_reports) + ' ' : ''}नकली अभ्यास रिपोर्टें दिख रही हैं। ये असली लोगों के बारे में नहीं हैं।`
                  )
                : tr(
                    `Off: showing only real reports filed through VigilRx${demoStatus ? ` (${num(demoStatus.real_reports)} so far)` : ''}.`,
                    `बंद: सिर्फ़ VigilRx पर भेजी गई असली रिपोर्टें दिख रही हैं${demoStatus ? ` (अब तक ${num(demoStatus.real_reports)})` : ''}।`
                  )}
            </p>
          </div>
          <Switch on={demo} onChange={changeDemo} label={tr('Show demo data', 'डेमो डेटा दिखाएँ')} disabled={busy} />
        </div>
        {demo && demoStatus?.controls_enabled !== false && (
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => runDemo('add')}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0F766E] px-4 font-semibold text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
              {tr('Add 50 more reports', '50 और रिपोर्टें जोड़ें')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => runDemo('burst')}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Siren className="h-5 w-5" aria-hidden="true" />
              {tr('Add a made-up outbreak', 'एक नकली प्रकोप जोड़ें')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => runDemo('clear')}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl px-3 font-medium text-red-800 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-5 w-5" aria-hidden="true" />
              {tr('Remove practice data', 'अभ्यास डेटा हटाएँ')}
            </button>
          </div>
        )}
        {demo && demoStatus?.controls_enabled === false && (
          <p className="text-amber-950">
            {tr('Adding practice data is switched off on this server.', 'इस सर्वर पर अभ्यास डेटा जोड़ना बंद है।')}
          </p>
        )}
        {toast && (
          <p className="text-slate-800" aria-live="polite">
            {tr(toast.en, toast.hi)}
          </p>
        )}
      </section>

      {/* Filters: the choices are the ones that exist in the dataset shown */}
      <section className={`${card} space-y-4`}>
        <h2 className="text-xl font-semibold text-slate-900">{tr('Show trends for', 'किसके रुझान दिखाएँ')}</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block space-y-1.5">
            <span className="text-slate-800">{tr('Medicine', 'दवा')}</span>
            <select value={drugFilter} onChange={(e) => setDrugFilter(e.target.value)} className={selectCls}>
              <option value="all">{tr('All medicines', 'सभी दवाएँ')}</option>
              {filters.drugs.map((d) => (
                <option key={d} value={d}>
                  {saltTitle(d)}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-slate-800">{tr('Age', 'उम्र')}</span>
            <select value={ageFilter} onChange={(e) => setAgeFilter(e.target.value)} className={selectCls}>
              <option value="all">{tr('All ages', 'सभी उम्र')}</option>
              {filters.age_groups.map((a) => (
                <option key={a} value={a}>
                  {ageBandLabel(a)}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-slate-800">{tr('State', 'राज्य')}</span>
            <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className={selectCls}>
              <option value="all">{tr('All states', 'सभी राज्य')}</option>
              {filters.states.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[#0F766E]">
            {tr('More options', 'और विकल्प')}
          </summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-slate-800">{tr('Which medicines to count', 'कौन-सी दवाएँ गिनें')}</span>
              <select
                value={roleScope}
                onChange={(e) => setRoleScope(e.target.value as typeof roleScope)}
                className={selectCls}
              >
                <option value="suspected">
                  {tr('Only the one people thought caused it', 'सिर्फ़ वह जिससे लोगों को परेशानी लगी')}
                </option>
                <option value="all">{tr('Every medicine they were taking', 'हर दवा जो वे ले रहे थे')}</option>
              </select>
            </label>
          </div>
        </details>
        {filtersActive && (
          <button
            type="button"
            onClick={clearFilters}
            className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
          >
            {tr('Clear filters', 'फ़िल्टर हटाएँ')}
          </button>
        )}
      </section>

      {loadError != null && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900" role="alert">
          {errorText(loadError, 'We could not load the trends. Please try again.', 'रुझान लोड नहीं हो सके। फिर कोशिश करें।')}
        </div>
      )}

      {loading && !data && (
        <p className="py-12 text-center text-slate-600" aria-live="polite">
          {tr('Loading trends…', 'रुझान लोड हो रहे हैं…')}
        </p>
      )}

      {data && data.total_reports === 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-6 text-slate-800">
          <Info className="mt-0.5 h-6 w-6 shrink-0 text-slate-600" />
          <div className="space-y-2">
            <p>
              {filtersActive
                ? demo
                  ? tr('No practice reports match these filters.', 'इन फ़िल्टरों से कोई अभ्यास रिपोर्ट मेल नहीं खाती।')
                  : tr('No real reports match these filters.', 'इन फ़िल्टरों से कोई असली रिपोर्ट मेल नहीं खाती।')
                : demo
                  ? tr('There is no practice data yet.', 'अभी कोई अभ्यास डेटा नहीं है।')
                  : tr(
                      'No real reports yet. Reports that people file through VigilRx will appear here. Switch on demo data to see how this page works.',
                      'अभी कोई असली रिपोर्ट नहीं है। लोग VigilRx पर जो रिपोर्टें भेजेंगे, वे यहाँ दिखेंगी। यह पेज कैसे काम करता है, यह देखने के लिए डेमो डेटा चालू करें।'
                    )}
            </p>
            {filtersActive && (
              <button
                type="button"
                onClick={clearFilters}
                className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
              >
                {tr('Clear filters', 'फ़िल्टर हटाएँ')}
              </button>
            )}
          </div>
        </div>
      )}

      {cameFromReport && !demo && (
        <div
          ref={summaryRef}
          className="scroll-mt-24 rounded-2xl border border-teal-200 border-l-8 border-l-teal-600 bg-teal-50 p-4 text-teal-950"
          aria-live="polite"
        >
          <span className="font-semibold">{tr('Showing real reports only.', 'सिर्फ़ असली रिपोर्टें दिख रही हैं।')}</span>{' '}
          {tr(
            'Your report is included in the totals below. Weekly bars and signals appear once a group has at least 5 reports, so a single new report may not change them.',
            'आपकी रिपोर्ट नीचे की कुल संख्या में शामिल है। हफ़्तेवार पट्टियाँ और संकेत तभी दिखते हैं जब किसी समूह में कम से कम 5 रिपोर्टें हों, इसलिए एक नई रिपोर्ट से शायद ये न बदलें।'
          )}
        </div>
      )}

      {data && data.total_reports > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
            <Tile
              label={tr('Reports', 'रिपोर्टें')}
              value={data.total_reports}
              sub={
                drugFilter !== 'all'
                  ? tr(`That include ${saltTitle(drugFilter)}`, `जिनमें ${saltTitle(drugFilter)} है`)
                  : demo
                    ? tr('Practice data', 'अभ्यास डेटा')
                    : tr('Real reports', 'असली रिपोर्टें')
              }
            />
            {/* Same number as the list below; the sub-line says how many of them to look at first. */}
            <Tile
              label={tr('Side effects to look into', 'जाँचने लायक साइड इफ़ेक्ट')}
              value={signals.length}
              sub={tr(
                `${num(data.active_signals_count)} with high or medium priority`,
                `${num(data.active_signals_count)} की प्राथमिकता ऊँची या मध्यम`
              )}
            />
            <Tile
              label={tr('Medicine pairs reported together', 'साथ में बताई गई दवाओं की जोड़ियाँ')}
              value={data.combo_signals_count}
              sub={tr('Does not prove they interact', 'इससे यह साबित नहीं होता कि वे आपस में असर करती हैं')}
            />
            <Tile
              label={tr('Places with unusually many reports', 'असामान्य रूप से ज़्यादा रिपोर्टों वाली जगहें')}
              value={data.geo_clusters_count}
              sub={tr('Checked against chance', 'संयोग से तुलना करके जाँचा गया')}
            />
          </div>

          {(data.highlights ?? []).length > 0 && (
            <section className="rounded-2xl border border-teal-200 bg-teal-50/60 p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-[#0B5E58] sm:text-base">
                {tr('What stands out in this view', 'इस दृश्य की मुख्य बातें')}
              </h2>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-800 sm:text-base">
                {(data.highlights ?? []).map((item, idx) => (
                  <li key={`${item.kind}-${idx}`}>{tr(item.en, item.hi)}</li>
                ))}
              </ul>
            </section>
          )}

          {/* Card 1: Side effects to look into — horizontal switcher saves vertical scroll */}
          <section className={`${card} space-y-4`}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-semibold text-slate-900">
                {tr('Side effects to look into', 'जाँचने लायक साइड इफ़ेक्ट')}
              </h2>
              <div
                role="tablist"
                aria-label={tr('Choose how to view signals', 'संकेत देखने का तरीका चुनें')}
                className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 sm:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {(
                  [
                    { id: 'list', en: 'List', hi: 'सूची' },
                    { id: 'heatmap', en: 'Heatmap', hi: 'हीटमैप' },
                    { id: 'forest', en: 'Forest plot', hi: 'फ़ॉरेस्ट प्लॉट' },
                    { id: 'volcano', en: 'Volcano', hi: 'वॉल्केनो' },
                    { id: 'table', en: 'Stats table', hi: 'आँकड़ों की तालिका' },
                  ] as const
                ).map((tab) => {
                  const activeTab = signalView === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab}
                      onClick={() => setSignalView(tab.id)}
                      className={`shrink-0 min-h-9 rounded-full border px-3.5 text-sm font-medium transition-colors cursor-pointer ${
                        activeTab
                          ? 'border-[#0F766E] bg-[#0F766E] text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      {tr(tab.en, tab.hi)}
                    </button>
                  )
                })}
              </div>
            </div>

            <p className="text-sm text-slate-700 sm:text-base">
              {signalView === 'list' &&
                tr(
                  'Reported more often with one medicine than with others. This is a clue for expert review, not proof of cause. Tap any item for details.',
                  'किसी एक दवा के साथ बाकी दवाओं से ज़्यादा बताए गए। यह जाँच का संकेत है, कारण का सबूत नहीं। विवरण के लिए किसी पर टैप करें।'
                )}
              {signalView === 'heatmap' &&
                tr(
                  'Top medicines against top side effects in this view. Darker squares show stronger reporting; striped squares (<5) are hidden for privacy.',
                  'इस दृश्य की प्रमुख दवाएँ और साइड इफ़ेक्ट। गहरे खाने ज़्यादा रिपोर्टिंग दिखाते हैं; धारीदार खाने (<5) निजता के लिए छिपे हैं।'
                )}
              {signalView === 'forest' &&
                tr(
                  'Dots further right show stronger reporting (PRR); shorter horizontal lines mean steadier numbers. Tap a row to open the full dossier.',
                  'दाईं ओर के बिंदु ज़्यादा रिपोर्टिंग (PRR) दिखाते हैं; छोटी क्षैतिज रेखाएँ ज़्यादा स्थिर संख्याएँ बताती हैं। पूरे विवरण के लिए टैप करें।'
                )}
              {signalView === 'volcano' &&
                tr(
                  'Plots reporting strength (right) against statistical certainty (up). Larger bubbles mean more reports. Tap any bubble for details.',
                  'दाईं ओर रिपोर्टिंग की मज़बूती और ऊपर निश्चितता दिखती है। बड़े गोले ज़्यादा रिपोर्टें बताते हैं। विवरण के लिए किसी गोले पर टैप करें।'
                )}
              {signalView === 'table' &&
                tr(
                  'Sortable disproportionality metrics (PRR, 95% CI, IC₀₂₅, pair-level FDR q-value, and evidence stability). Click a row for the full dossier.',
                  'क्रम बदलने योग्य आँकड़े (PRR, 95% CI, IC₀₂₅, FDR q और डेटा की स्थिरता)। पूरे विवरण के लिए किसी पंक्ति पर क्लिक करें।'
                )}
            </p>

            {signals.length === 0 ? (
              <p className="pt-2 text-slate-700">
                {tr('Nothing stands out for these filters.', 'इन फ़िल्टरों में कुछ अलग नहीं दिखता।')}
              </p>
            ) : (
              <>
                {signalView === 'list' && (
                  <>
                    <ul className="divide-y divide-slate-200 border-t border-slate-200">
                      {shownSignals.map((s) => (
                        <SignalRow key={s.signal_id} s={s} onOpen={() => setSelectedSignal(s)} />
                      ))}
                    </ul>
                    {signals.length > SHOW_FIRST && (
                      <button
                        type="button"
                        onClick={() => setShowAll((v) => !v)}
                        className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
                      >
                        {showAll ? tr('Show fewer', 'कम दिखाएँ') : tr(`Show all ${signals.length}`, `सभी ${signals.length} दिखाएँ`)}
                      </button>
                    )}
                  </>
                )}
                {signalView === 'heatmap' && (
                  <SignalHeatmapChart heatmap={data.heatmap} signals={signals} onSelectSignal={setSelectedSignal} />
                )}
                {signalView === 'forest' && (
                  <SignalForestPlot signals={signals} onSelectSignal={setSelectedSignal} />
                )}
                {signalView === 'volcano' && (
                  <Suspense fallback={<ChartFallback />}>
                    <SignalVolcanoChart signals={signals} onSelectSignal={setSelectedSignal} />
                  </Suspense>
                )}
                {signalView === 'table' && (
                  <RankedSignalsTable signals={signals} onSelectSignal={setSelectedSignal} />
                )}
              </>
            )}

            <details className="border-t border-slate-200 pt-3 text-sm text-slate-600">
              <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900">
                {tr('Method & dataset notes', 'तरीका और डेटा नोट्स')}
              </summary>
              <div className="mt-2.5 space-y-2">
                <p>
                  {tr(
                    'Counting: each report counts once per active ingredient and once per reaction. The 2×2 tables always use the full selected cohort (N) before the medicine filter. IC₀₂₅ uses the Norén Bayesian shrinkage approximation. Both pair-level screening and city clusters use exact hypergeometric tests with Benjamini–Hochberg FDR correction. Cells with fewer than 5 reports are suppressed.',
                    'गिनती: हर रिपोर्ट प्रति सक्रिय सामग्री और प्रति रिएक्शन एक बार गिनी जाती है। 2×2 तालिकाएँ दवा फ़िल्टर से पहले चुने गए पूरे डेटा (N) का उपयोग करती हैं। IC₀₂₅ Norén Bayesian shrinkage अनुमान का उपयोग करता है। जोड़ी-स्तर की जाँच और शहर समूह दोनों में Benjamini–Hochberg FDR के साथ exact hypergeometric जाँच का उपयोग होता है। 5 से कम रिपोर्टों वाले खाने छिपाए जाते हैं।'
                  )}
                </p>
                <p>{cohortNote(data)}</p>
                <p>
                  {tr(
                    `${data.suppressed_cells_count} demographic or weekly cells with fewer than 5 reports were hidden.`,
                    `5 से कम रिपोर्टों वाले ${data.suppressed_cells_count} जनसांख्यिकीय या साप्ताहिक खाने छिपाए गए।`
                  )}
                </p>
              </div>
            </details>
          </section>

          {/* Card 2: Reporting patterns — 1 compact tabbed card instead of 3 stacked charts */}
          <section className={`${card} space-y-4`}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-semibold text-slate-900">
                {tr('Reporting patterns', 'रिपोर्टिंग के पैटर्न')}
              </h2>
              <div
                role="tablist"
                aria-label={tr('Choose reporting breakdown', 'रिपोर्टिंग का विभाजन चुनें')}
                className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 sm:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {(
                  [
                    { id: 'weekly', en: 'Weekly trend', hi: 'हफ़्तेवार रुझान', available: (data.weekly_trends ?? []).length > 0 },
                    { id: 'city', en: 'By city', hi: 'शहर के अनुसार', available: true },
                    { id: 'age', en: 'By age', hi: 'उम्र के अनुसार', available: true },
                    { id: 'sex', en: 'By sex', hi: 'लिंग के अनुसार', available: (data.sex_trends ?? []).length > 0 },
                  ] as const
                )
                  .filter((t) => t.available)
                  .map((tab) => {
                    const effectiveView: PatternView =
                      patternView === 'weekly' && (data.weekly_trends ?? []).length === 0 ? 'city' : patternView
                    const isActive = effectiveView === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setPatternView(tab.id)}
                        className={`shrink-0 min-h-9 rounded-full border px-3.5 text-sm font-medium transition-colors cursor-pointer ${
                          isActive
                            ? 'border-[#0F766E] bg-[#0F766E] text-white'
                            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        {tr(tab.en, tab.hi)}
                      </button>
                    )
                  })}
              </div>
            </div>

            {(() => {
              const effectiveView: PatternView =
                patternView === 'weekly' && (data.weekly_trends ?? []).length === 0 ? 'city' : patternView
              if (effectiveView === 'weekly') {
                return (
                  <div className="space-y-3">
                    <p className="text-sm text-slate-700 sm:text-base">
                      {tr(
                        'Reports received each week (grey bars) and serious reports (dark red line) for the filters above. The latest week is highlighted.',
                        'ऊपर के फ़िल्टरों के लिए हर हफ़्ते आई रिपोर्टें (स्लेटी पट्टियाँ) और गंभीर रिपोर्टें (गहरी लाल रेखा)। सबसे नया हफ़्ता रंगीन है।'
                      )}
                    </p>
                    <Suspense fallback={<ChartFallback />}>
                      <WeeklyTrendChart data={data.weekly_trends ?? []} />
                    </Suspense>
                  </div>
                )
              }
              if (effectiveView === 'city') {
                return (
                  <Suspense fallback={<ChartFallback />}>
                    <GeoTrendChart data={data.geo_trends} />
                  </Suspense>
                )
              }
              if (effectiveView === 'sex') {
                return (
                  <div className="space-y-3">
                    <p className="text-sm text-slate-700 sm:text-base">
                      {tr(
                        'Teal bars show reports by sex (groups with fewer than 5 are hidden). The dark red line shows what share were serious.',
                        'हरी पट्टियाँ लिंग के हिसाब से रिपोर्टें दिखाती हैं (5 से कम वाले समूह छिपे हैं)। गहरी लाल रेखा बताती है कि उनमें कितना हिस्सा गंभीर था।'
                      )}
                    </p>
                    <Suspense fallback={<ChartFallback />}>
                      <SexTrendChart data={data.sex_trends ?? []} />
                    </Suspense>
                  </div>
                )
              }
              return (
                <div className="space-y-3">
                  <p className="text-sm text-slate-700 sm:text-base">
                    {tr(
                      'Grey bars show total reports in each age group. The dark red line shows what share of them were serious.',
                      'स्लेटी पट्टियाँ हर उम्र के समूह की कुल रिपोर्टें दिखाती हैं। गहरी लाल रेखा बताती है कि उनमें कितना हिस्सा गंभीर था।'
                    )}
                  </p>
                  <Suspense fallback={<ChartFallback />}>
                    <AgeTrendChart data={data.age_trends} />
                  </Suspense>
                </div>
              )
            })()}
          </section>

          {data.combo_signals.length > 0 && (
            <section className={`${card} space-y-3`}>
              <h2 className="text-xl font-semibold text-slate-900">
                {tr('Medicines often reported together', 'अक्सर साथ में बताई गई दवाएँ')}
              </h2>
              <p className="text-slate-700">
                {tr(
                  'People taking both of these reported this problem more often than people taking either one. This is a pattern to check, not proof that the two medicines interact.',
                  'जो लोग ये दोनों दवाएँ ले रहे थे, उन्होंने यह परेशानी किसी एक दवा लेने वालों से ज़्यादा बताई। यह जाँचने लायक पैटर्न है, इसका सबूत नहीं कि दोनों दवाएँ आपस में असर करती हैं।'
                )}
              </p>
              <ul className="divide-y divide-slate-200 border-y border-slate-200">
                {data.combo_signals.map((c) => (
                  <li key={c.combo_id} className="py-3">
                    <div className="font-semibold text-slate-900">
                      {plainSymptom(c.meddra_pt)}{' '}
                      <span className="font-normal text-slate-700">
                        {tr(
                          `with ${inlineSalt(c.salt_a)} and ${inlineSalt(c.salt_b)}`,
                          `· ${c.salt_a} और ${c.salt_b} के साथ`
                        )}
                      </span>
                    </div>
                    <div className="text-slate-700">
                      {num(c.co_report_count)} {tr('reports', 'रिपोर्टें')}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <SignalDossierDrawer signal={selectedSignal} onClose={() => setSelectedSignal(null)} />
    </div>
  )
}
