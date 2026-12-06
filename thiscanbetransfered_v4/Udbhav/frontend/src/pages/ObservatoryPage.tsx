import React, { useCallback, useEffect, useState } from 'react'
import { ChevronRight, Info, Plus, Siren, Trash2 } from 'lucide-react'
import { api, DemoDataStatus, ObservatoryResponse, SignalRecord } from '../lib/api'
import { SignalDossierDrawer } from '../components/SignalDossierDrawer'
import { SignalForestPlot } from '../components/SignalForestPlot'
import { AgeTrendChart, GeoTrendChart } from '../components/TrendCharts'
import { plainSymptom } from '../lib/plainLanguage'
import { PRIORITY_TEXT, howMuchMoreOften, labelStatus } from '../lib/signalWords'

const card = 'rounded-2xl border border-slate-200 bg-white p-6 sm:p-8'
const selectCls =
  'min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-slate-900 focus:border-[#0F766E] focus:outline-none'
const SHOW_FIRST = 8

const Tile: React.FC<{ label: string; value: number; sub: string }> = ({ label, value, sub }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-5">
    <div className="text-slate-700">{label}</div>
    <div className="mt-1 text-3xl font-bold text-slate-900 tabular-nums">{value.toLocaleString()}</div>
    <div className="mt-1 text-slate-600">{sub}</div>
  </div>
)

const DEMO_KEY = 'vigilrx.demoData'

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
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-4 py-4 text-left hover:bg-slate-50 cursor-pointer sm:px-2"
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-lg font-semibold text-slate-900">
            {plainSymptom(s.meddra_pt)} <span className="font-normal text-slate-700">with {s.display_salt.toLowerCase()}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-0.5 font-medium ${p.cls}`}>{p.label}</span>
            <span className={`rounded-full px-3 py-0.5 ${status.cls}`}>{status.label}</span>
          </div>
          <div className="text-slate-700">
            {s.report_count} reports · {howMuchMoreOften(s.prr)} with other medicines
            {s.top_city ? ` · most from ${s.top_city}` : ''}
          </div>
        </div>
        <ChevronRight className="h-6 w-6 shrink-0 text-slate-500" />
      </button>
    </li>
  )
}

export const ObservatoryPage: React.FC = () => {
  const [data, setData] = useState<ObservatoryResponse | null>(null)
  const [filters, setFilters] = useState<{ drugs: string[]; states: string[]; age_groups: string[] }>({
    drugs: [],
    states: [],
    age_groups: [],
  })

  // Demo switch: on = made-up practice reports only, off = real reports people filed.
  const [demo, setDemo] = useState<boolean>(() => localStorage.getItem(DEMO_KEY) !== 'off')
  const [demoStatus, setDemoStatus] = useState<DemoDataStatus | null>(null)
  const cohort = demo ? 'simulated' : 'live'
  const [roleScope, setRoleScope] = useState<'suspected' | 'all'>('suspected')
  const [drugFilter, setDrugFilter] = useState('all')
  const [ageFilter, setAgeFilter] = useState('all')
  const [stateFilter, setStateFilter] = useState('all')
  const [showAll, setShowAll] = useState(false)

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [selectedSignal, setSelectedSignal] = useState<SignalRecord | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [obs, flt] = await Promise.all([
        api.getObservatory({ cohort, drug: drugFilter, age_group: ageFilter, state: stateFilter, role_scope: roleScope }),
        api.getFilters(),
      ])
      setData(obs)
      setFilters(flt)
    } catch (err: any) {
      setLoadError(err?.message || 'We could not load the trends. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [cohort, drugFilter, ageFilter, stateFilter, roleScope])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Turning demo data on fills the practice set if there is none yet.
  useEffect(() => {
    localStorage.setItem(DEMO_KEY, demo ? 'on' : 'off')
    setToast(null)
    let live = true
    ;(async () => {
      try {
        let st = await api.getDemoData()
        if (demo && st.practice_reports === 0 && st.controls_enabled) {
          setBusy(true)
          setToast('Creating practice data. This takes a few seconds…')
          st = await api.loadDemoData()
          setToast(`Created ${st.practice_reports.toLocaleString()} practice reports.`)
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
    if (kind === 'clear' && !window.confirm('Remove all practice reports? Real reports are kept.')) return
    setBusy(true)
    try {
      if (kind === 'add') {
        const res = await api.addDemoData(50)
        setToast(`Added ${res.added} practice reports.`)
        setDemoStatus(res)
      } else if (kind === 'burst') {
        const res = await api.simulateBurst()
        setToast(`Added ${res.inserted} reports of a made-up outbreak: ${res.brand} in ${res.location}.`)
        setDemoStatus(await api.getDemoData())
      } else {
        const res = await api.clearDemoData()
        setToast(`Removed ${res.removed.toLocaleString()} practice reports. Switch demo data off and on to create them again.`)
        setDemoStatus(res)
      }
      await loadData()
    } catch (err: any) {
      const msg = String(err?.message || '')
      setToast(msg.includes('disabled') ? 'Practice controls are switched off on this server.' : msg || 'That did not work.')
    } finally {
      setBusy(false)
    }
  }

  const filtersActive = drugFilter !== 'all' || ageFilter !== 'all' || stateFilter !== 'all'
  const signals = data?.signals ?? []
  const shownSignals = showAll ? signals : signals.slice(0, SHOW_FIRST)

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6 sm:py-10">
      <div className="space-y-3">
        <h1 className="text-3xl font-bold text-slate-900">Safety trends</h1>
        <p className="text-lg text-slate-700">
          What people across India report through VigilRx. We look for side effects that are reported more often with
          one medicine than with others, so that experts can check them.
        </p>
      </div>

      {/* Demo switch */}
      <section
        className={`space-y-4 rounded-2xl border-2 p-5 sm:p-6 ${demo ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900">Demo data</h2>
            <p className={demo ? 'text-amber-950' : 'text-slate-700'}>
              {demo
                ? `On: showing ${
                    demoStatus ? demoStatus.practice_reports.toLocaleString() + ' ' : ''
                  }made-up practice reports. They do not describe real people.`
                : `Off: showing only real reports filed through VigilRx${
                    demoStatus ? ` (${demoStatus.real_reports.toLocaleString()} so far)` : ''
                  }.`}
            </p>
          </div>
          <Switch on={demo} onChange={setDemo} label="Show demo data" disabled={busy} />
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
              Add 50 more reports
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => runDemo('burst')}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Siren className="h-5 w-5" aria-hidden="true" />
              Add a made-up outbreak
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => runDemo('clear')}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl px-3 font-medium text-red-800 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-5 w-5" aria-hidden="true" />
              Remove practice data
            </button>
          </div>
        )}
        {demo && demoStatus?.controls_enabled === false && (
          <p className="text-amber-950">Adding practice data is switched off on this server.</p>
        )}
        {toast && (
          <p className="text-slate-800" aria-live="polite">
            {toast}
          </p>
        )}
      </section>

      {/* Filters */}
      <section className={`${card} space-y-4`}>
        <h2 className="text-xl font-semibold text-slate-900">Show trends for</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block space-y-1.5">
            <span className="text-slate-800">Medicine</span>
            <select value={drugFilter} onChange={(e) => setDrugFilter(e.target.value)} className={selectCls}>
              <option value="all">All medicines</option>
              {filters.drugs.map((d) => (
                <option key={d} value={d}>
                  {d.charAt(0).toUpperCase() + d.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-slate-800">Age</span>
            <select value={ageFilter} onChange={(e) => setAgeFilter(e.target.value)} className={selectCls}>
              <option value="all">All ages</option>
              {filters.age_groups.map((a) => (
                <option key={a} value={a}>
                  {a === '65+' ? '65 or older' : `${a.replace('-', ' to ')} years`}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-slate-800">State</span>
            <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className={selectCls}>
              <option value="all">All states</option>
              {filters.states.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[#0F766E]">More options</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-slate-800">Which medicines to count</span>
              <select
                value={roleScope}
                onChange={(e) => setRoleScope(e.target.value as typeof roleScope)}
                className={selectCls}
              >
                <option value="suspected">Only the one people thought caused it</option>
                <option value="all">Every medicine they were taking</option>
              </select>
            </label>
          </div>
        </details>
        {filtersActive && (
          <button
            type="button"
            onClick={() => {
              setDrugFilter('all')
              setAgeFilter('all')
              setStateFilter('all')
            }}
            className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
          >
            Clear filters
          </button>
        )}
      </section>

      {loadError && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900" role="alert">
          {loadError}
        </div>
      )}

      {loading && !data && (
        <p className="py-12 text-center text-slate-600" aria-live="polite">
          Loading trends…
        </p>
      )}

      {data && data.total_reports === 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-6 text-slate-800">
          <Info className="mt-0.5 h-6 w-6 shrink-0 text-slate-600" />
          <p>
            {demo
              ? 'There is no practice data yet.'
              : filtersActive
                ? 'No real reports match these filters.'
                : 'No real reports yet. Reports that people file through VigilRx will appear here. Switch on demo data to see how this page works.'}
          </p>
        </div>
      )}

      {data && data.total_reports > 0 && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Tile label="Reports" value={data.total_reports} sub={demo ? 'Practice data' : 'Real reports'} />
            <Tile
              label="Side effects to look into"
              value={data.active_signals_count}
              sub="Reported more often than expected"
            />
            <Tile
              label="Medicine pairs reported together"
              value={data.combo_signals_count}
              sub="Does not prove they interact"
            />
            <Tile
              label="Places with unusually many reports"
              value={data.geo_clusters_count}
              sub="Checked against chance"
            />
          </div>

          <section className={`${card} space-y-2`}>
            <h2 className="text-xl font-semibold text-slate-900">Side effects to look into</h2>
            <p className="text-slate-700">
              These come up more often with one medicine than with others. That does not prove the medicine causes
              them; it means an expert should check. Tap one to see why it is on this list.
            </p>
            {signals.length === 0 ? (
              <p className="pt-2 text-slate-700">Nothing stands out for these filters.</p>
            ) : (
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
                    {showAll ? 'Show fewer' : `Show all ${signals.length}`}
                  </button>
                )}
              </>
            )}
          </section>

          <section className={`${card} space-y-3`}>
            <h2 className="text-xl font-semibold text-slate-900">Where reports come from</h2>
            <GeoTrendChart data={data.geo_trends} />
          </section>

          <section className={`${card} space-y-3`}>
            <h2 className="text-xl font-semibold text-slate-900">Reports by age</h2>
            <p className="text-slate-700">
              Grey bars show how many reports came from each age group. The red line shows what share of them were
              serious.
            </p>
            <AgeTrendChart data={data.age_trends} />
          </section>

          {data.combo_signals.length > 0 && (
            <section className={`${card} space-y-3`}>
              <h2 className="text-xl font-semibold text-slate-900">Medicines often reported together</h2>
              <p className="text-slate-700">
                People taking both of these reported this problem more often than people taking either one. This is a
                pattern to check, not proof that the two medicines interact.
              </p>
              <ul className="divide-y divide-slate-200 border-y border-slate-200">
                {data.combo_signals.map((c) => (
                  <li key={c.combo_id} className="py-3">
                    <div className="font-semibold text-slate-900">
                      {plainSymptom(c.meddra_pt)}{' '}
                      <span className="font-normal text-slate-700">
                        with {c.salt_a.toLowerCase()} and {c.salt_b.toLowerCase()}
                      </span>
                    </div>
                    <div className="text-slate-700">{c.co_report_count} reports</div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <details className={`${card}`}>
            <summary className="flex min-h-11 cursor-pointer items-center text-lg font-semibold text-slate-900">
              For safety experts
            </summary>
            <div className="mt-4 space-y-8">
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">Disproportionality: PRR with 95% confidence interval</h3>
                <SignalForestPlot signals={data.signals} onSelectSignal={setSelectedSignal} />
              </div>
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">Ranked signals</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="border-b border-slate-300 text-slate-600">
                      <tr>
                        <th className="py-2 pr-4 font-medium">Ingredient · PT</th>
                        <th className="py-2 pr-4 font-medium">a</th>
                        <th className="py-2 pr-4 font-medium">PRR (95% CI)</th>
                        <th className="py-2 pr-4 font-medium">IC₀₂₅</th>
                        <th className="py-2 font-medium">Reference</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.signals.map((s) => (
                        <tr key={s.signal_id} className="border-b border-slate-100 align-top">
                          <td className="py-2 pr-4 text-slate-900">
                            {s.display_salt} · {s.meddra_pt}
                          </td>
                          <td className="py-2 pr-4 tabular-nums">{s.report_count}</td>
                          <td className="py-2 pr-4 tabular-nums">
                            {s.prr} ({s.prr_ci_lower}–{s.prr_ci_upper})
                          </td>
                          <td className="py-2 pr-4 tabular-nums">{s.ic_025}</td>
                          <td className="py-2 text-slate-700">{s.expectedness_status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-slate-600">{data.counting_rule}</p>
                <p className="text-slate-600">{data.cohort_banner}</p>
                <p className="text-slate-600">
                  Geographic clusters: Poisson test with Benjamini–Hochberg correction, p &lt; 0.001.{' '}
                  {data.suppressed_cells_count} cells with fewer than 5 reports were hidden.
                </p>
              </div>
            </div>
          </details>
        </>
      )}

      <SignalDossierDrawer signal={selectedSignal} onClose={() => setSelectedSignal(null)} />
    </div>
  )
}
