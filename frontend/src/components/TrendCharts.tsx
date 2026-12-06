import React, { useEffect, useRef, useState } from 'react'
import echarts from '../lib/echartsCore'
import { getLang, tr, useLang } from '../lib/lang'

interface GeoItem {
  city: string
  state: string
  report_count: number
  serious_count: number
  serious_rate_pct: number
  serious_enrichment_vs_baseline: number
}

interface AgeItem {
  age_group: string
  suppressed: boolean
  report_count: number | null
  serious_rate_pct: number | null
}

export const GeoTrendChart: React.FC<{ data: GeoItem[] }> = ({ data }) => {
  const ref = useRef<HTMLDivElement | null>(null)
  const [metric, setMetric] = useState<'enrichment' | 'volume'>('enrichment')
  const lang = useLang()

  useEffect(() => {
    if (!ref.current) return
    const chart = echarts.init(ref.current)
    const sliced = [...data].slice(0, 10).reverse()

    chart.setOption({
      grid: { left: 16, right: 24, top: 20, bottom: 28, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#FFFFFF',
        borderColor: '#E2E8F0',
        textStyle: { color: '#0F172A', fontSize: 13 },
        formatter: (params: any) => {
          const idx = params[0].dataIndex
          const row = sliced[idx]
          return [
            `<b>${row.city}, ${row.state}</b>`,
            `${tr('Reports', 'रिपोर्टें')}: ${row.report_count}`,
            `${tr('Serious', 'गंभीर')}: ${row.serious_count} (${row.serious_rate_pct}%)`,
            `${tr('Serious reports compared with the average place', 'औसत जगह के मुकाबले गंभीर रिपोर्टें')}: <b>${row.serious_enrichment_vs_baseline}×</b>`,
          ].join('<br/>')
        },
      },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#F1F5F9' } },
        axisLabel: { color: '#475569', fontSize: 13 },
      },
      yAxis: {
        type: 'category',
        data: sliced.map((d) => `${d.city}`),
        axisLabel: { color: '#334155', fontSize: 13 },
        axisLine: { lineStyle: { color: '#CBD5E1' } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 22,
          data: sliced.map((d) => ({
            value: metric === 'enrichment' ? d.serious_enrichment_vs_baseline : d.report_count,
            itemStyle: {
              color:
                metric === 'enrichment' && d.serious_enrichment_vs_baseline >= 2.0
                  ? '#B91C1C'
                  : '#0F766E',
              borderRadius: [0, 4, 4, 0],
            },
          })),
        },
      ],
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [data, metric, lang])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-slate-600">
          {metric === 'enrichment'
            ? tr(
                '1× means the same as the average place. Red bars are places with at least twice as many serious reports as usual.',
                '1× का मतलब औसत जगह जितना। लाल पट्टियाँ वे जगहें हैं जहाँ गंभीर रिपोर्टें आम से कम से कम दोगुनी हैं।'
              )
            : tr(
                'Big cities send more reports simply because more people live there.',
                'बड़े शहरों से ज़्यादा रिपोर्टें सिर्फ़ इसलिए आती हैं क्योंकि वहाँ ज़्यादा लोग रहते हैं।'
              )}
        </p>
        <div className="inline-flex rounded-xl border border-slate-300 p-1" role="radiogroup" aria-label={tr('What to show', 'क्या दिखाएँ')}>
          <button
            type="button"
            role="radio"
            aria-checked={metric === 'enrichment'}
            onClick={() => setMetric('enrichment')}
            className={`min-h-10 rounded-lg px-3 cursor-pointer ${
              metric === 'enrichment' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {tr('Serious reports vs average', 'औसत के मुकाबले गंभीर रिपोर्टें')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={metric === 'volume'}
            onClick={() => setMetric('volume')}
            className={`min-h-10 rounded-lg px-3 cursor-pointer ${
              metric === 'volume' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {tr('Number of reports', 'रिपोर्टों की संख्या')}
          </button>
        </div>
      </div>
      <div ref={ref} className="h-[320px] w-full" />
    </div>
  )
}

export const AgeTrendChart: React.FC<{ data: AgeItem[] }> = ({ data }) => {
  const ref = useRef<HTMLDivElement | null>(null)
  const lang = useLang()

  useEffect(() => {
    if (!ref.current) return
    const chart = echarts.init(ref.current)
    const visible = data.filter((d) => !d.suppressed)

    chart.setOption({
      grid: { left: 16, right: 16, top: 40, bottom: 48, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#FFFFFF',
        borderColor: '#E2E8F0',
        textStyle: { color: '#0F172A', fontSize: 13 },
      },
      legend: {
        bottom: 0,
        left: 'center',
        itemGap: 16,
        textStyle: { color: '#475569', fontSize: 13 },
      },
      xAxis: {
        type: 'category',
        data: visible.map((d) => `${d.age_group}`),
        axisLabel: { color: '#334155', fontSize: 13 },
      },
      yAxis: [
        {
          type: 'value',
          name: tr('Reports', 'रिपोर्टें'),
          nameGap: 12,
          nameTextStyle: { color: '#475569', fontSize: 13 },
          splitLine: { lineStyle: { color: '#F1F5F9' } },
          axisLabel: { color: '#475569', fontSize: 13 },
        },
        {
          type: 'value',
          name: tr('Serious', 'गंभीर'),
          nameGap: 12,
          nameTextStyle: { color: '#475569', fontSize: 13 },
          max: 100,
          splitLine: { show: false },
          axisLabel: { color: '#475569', fontSize: 13, formatter: '{value}%' },
        },
      ],
      series: [
        {
          name: tr('Reports', 'रिपोर्टें'),
          type: 'bar',
          barMaxWidth: 28,
          data: visible.map((d) => d.report_count),
          itemStyle: { color: '#CBD5E1', borderRadius: [4, 4, 0, 0] },
        },
        {
          name: tr('Share that were serious', 'इनमें गंभीर का हिस्सा'),
          type: 'line',
          yAxisIndex: 1,
          smooth: false,
          symbolSize: 8,
          data: visible.map((d) => d.serious_rate_pct),
          itemStyle: { color: '#B91C1C' },
          lineStyle: { width: 2.5, color: '#B91C1C' },
        },
      ],
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [data, lang])

  const suppressedGroups = data.filter((d) => d.suppressed).map((d) => d.age_group)

  return (
    <div className="space-y-2">
      <div ref={ref} className="h-[320px] w-full" />
      {suppressedGroups.length > 0 && (
        <p className="text-slate-600">
          {tr('Not shown to protect privacy (fewer than 5 reports)', 'निजता बचाने के लिए नहीं दिखाया (5 से कम रिपोर्टें)')}:{' '}
          {suppressedGroups.join(', ')}
        </p>
      )}
    </div>
  )
}

interface SexItem {
  sex: 'female' | 'male' | 'other' | 'unknown'
  suppressed: boolean
  report_count: number | null
  serious_rate_pct: number | null
}

const sexLabel = (sx: SexItem['sex']) => {
  if (sx === 'female') return tr('Female', 'महिला')
  if (sx === 'male') return tr('Male', 'पुरुष')
  if (sx === 'other') return tr('Other', 'अन्य')
  return tr('Not stated', 'दर्ज नहीं')
}

export const SexTrendChart: React.FC<{ data: SexItem[] }> = ({ data }) => {
  const ref = useRef<HTMLDivElement | null>(null)
  const lang = useLang()

  useEffect(() => {
    if (!ref.current) return
    const visible = data.filter((d) => !d.suppressed)
    if (!visible.length) return
    const chart = echarts.init(ref.current)

    chart.setOption({
      grid: { left: 16, right: 20, top: 36, bottom: 48, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#FFFFFF',
        borderColor: '#E2E8F0',
        textStyle: { color: '#0F172A', fontSize: 13 },
      },
      legend: {
        bottom: 0,
        left: 'center',
        itemGap: 16,
        textStyle: { color: '#475569', fontSize: 13 },
      },
      xAxis: {
        type: 'category',
        data: visible.map((d) => sexLabel(d.sex)),
        axisLabel: { color: '#334155', fontSize: 13 },
      },
      yAxis: [
        {
          type: 'value',
          name: tr('Reports', 'रिपोर्टें'),
          nameGap: 12,
          nameTextStyle: { color: '#475569', fontSize: 13 },
          splitLine: { lineStyle: { color: '#F1F5F9' } },
          axisLabel: { color: '#475569', fontSize: 13 },
        },
        {
          type: 'value',
          name: tr('Serious', 'गंभीर'),
          nameGap: 12,
          nameTextStyle: { color: '#475569', fontSize: 13 },
          max: 100,
          splitLine: { show: false },
          axisLabel: { color: '#475569', fontSize: 13, formatter: '{value}%' },
        },
      ],
      series: [
        {
          name: tr('Reports', 'रिपोर्टें'),
          type: 'bar',
          barMaxWidth: 36,
          data: visible.map((d) => d.report_count),
          itemStyle: { color: '#0F766E', borderRadius: [4, 4, 0, 0] },
        },
        {
          name: tr('Share that were serious', 'इनमें गंभीर का हिस्सा'),
          type: 'line',
          yAxisIndex: 1,
          smooth: false,
          symbolSize: 8,
          data: visible.map((d) => d.serious_rate_pct),
          itemStyle: { color: '#B91C1C' },
          lineStyle: { width: 2.5, color: '#B91C1C' },
        },
      ],
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [data, lang])

  const visible = data.filter((d) => !d.suppressed)
  const suppressedGroups = data.filter((d) => d.suppressed).map((d) => sexLabel(d.sex))

  if (!visible.length) {
    return (
      <p className="py-6 text-slate-700">
        {tr('Not enough reports with sex recorded yet (fewer than 5 per group).', 'अभी लिंग के आधार पर पर्याप्त रिपोर्टें नहीं हैं (प्रति समूह 5 से कम)।')}
      </p>
    )
  }

  return (
    <div className="space-y-2">
      <div ref={ref} className="h-[320px] w-full" />
      {suppressedGroups.length > 0 && (
        <p className="text-slate-600">
          {tr('Not shown to protect privacy (fewer than 5 reports)', 'निजता बचाने के लिए नहीं दिखाया (5 से कम रिपोर्टें)')}:{' '}
          {suppressedGroups.join(', ')}
        </p>
      )}
    </div>
  )
}

interface WeekItem {
  week: string
  week_start: string
  suppressed: boolean
  report_count: number | null
  serious_count: number | null
}

const weekLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(getLang() === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short' })

/**
 * Latest week compared with the average of the weeks before it (suppressed weeks are left out).
 * Checks all reports first, then serious reports (an outbreak can be small next to the usual volume
 * but stand out among serious reports).
 */
export function weeklySpike(
  data: WeekItem[]
): { latest: WeekItem; times: number; metric: 'report_count' | 'serious_count'; value: number } | null {
  if (data.length < 3) return null
  const latest = data[data.length - 1]
  const before = data.slice(0, -1).filter((d) => !d.suppressed && d.report_count !== null)
  if (latest.suppressed || before.length < 2) return null
  for (const metric of ['report_count', 'serious_count'] as const) {
    const value = latest[metric]
    if (value === null || value < 5) continue
    const avg = before.reduce((sum, d) => sum + (d[metric] ?? 0), 0) / before.length
    const times = avg > 0 ? value / avg : Infinity
    if (times >= 2) return { latest, times, metric, value }
  }
  return null
}

export const WeeklyTrendChart: React.FC<{ data: WeekItem[] }> = ({ data }) => {
  const ref = useRef<HTMLDivElement | null>(null)
  const spike = weeklySpike(data)
  const allHidden = data.every((d) => d.suppressed)
  const lang = useLang()

  useEffect(() => {
    if (!ref.current || allHidden) return
    const chart = echarts.init(ref.current)
    const last = data.length - 1

    chart.setOption({
      grid: { left: 16, right: 16, top: 40, bottom: 48, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#FFFFFF',
        borderColor: '#E2E8F0',
        textStyle: { color: '#0F172A', fontSize: 13 },
        formatter: (params: any) => {
          const row = data[params[0].dataIndex]
          const head = `<b>${tr('Week of', 'हफ़्ता शुरू')} ${weekLabel(row.week_start)}</b> (${row.week})`
          if (row.suppressed)
            return `${head}<br/>${tr('Fewer than 5 reports: hidden to protect privacy', '5 से कम रिपोर्टें: निजता बचाने के लिए छिपाया')}`
          return [
            head,
            `${tr('Reports', 'रिपोर्टें')}: ${row.report_count}`,
            `${tr('Serious reports', 'गंभीर रिपोर्टें')}: ${row.serious_count}`,
          ].join('<br/>')
        },
      },
      legend: {
        bottom: 0,
        left: 'center',
        itemGap: 16,
        textStyle: { color: '#475569', fontSize: 13 },
      },
      xAxis: {
        type: 'category',
        data: data.map((d) => weekLabel(d.week_start)),
        axisLabel: { color: '#334155', fontSize: 12, hideOverlap: true },
        axisLine: { lineStyle: { color: '#CBD5E1' } },
      },
      yAxis: {
        type: 'value',
        name: tr('Reports', 'रिपोर्टें'),
        nameGap: 12,
        minInterval: 1,
        nameTextStyle: { color: '#475569', fontSize: 13, align: 'left' },
        splitLine: { lineStyle: { color: '#F1F5F9' } },
        axisLabel: { color: '#475569', fontSize: 13 },
      },
      series: [
        {
          name: tr('Reports', 'रिपोर्टें'),
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#CBD5E1' },
          data: data.map((d, i) => ({
            value: d.suppressed ? null : d.report_count,
            itemStyle: {
              color: i === last && spike?.metric === 'report_count' ? '#B91C1C' : i === last ? '#0F766E' : '#CBD5E1',
              borderRadius: [4, 4, 0, 0],
            },
          })),
        },
        {
          name: tr('Serious reports', 'गंभीर रिपोर्टें'),
          type: 'line',
          smooth: false,
          symbolSize: (_: unknown, p: any) => (p.dataIndex === last && spike?.metric === 'serious_count' ? 12 : 7),
          connectNulls: false,
          data: data.map((d) => (d.suppressed ? null : d.serious_count)),
          itemStyle: { color: '#7F1D1D' },
          lineStyle: { width: 2, color: '#7F1D1D' },
        },
      ],
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [data, spike, allHidden, lang])

  const hidden = data.filter((d) => d.suppressed).map((d) => weekLabel(d.week_start))
  if (allHidden) {
    return (
      <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-700">
        {tr(
          'Every week so far has fewer than 5 reports, so the weekly bars are hidden to protect privacy. They appear once a week reaches 5 reports.',
          'अब तक हर हफ़्ते 5 से कम रिपोर्टें हैं, इसलिए निजता बचाने के लिए हफ़्तेवार पट्टियाँ छिपाई गई हैं। किसी हफ़्ते 5 रिपोर्टें होते ही ये दिखेंगी।'
        )}
      </p>
    )
  }

  return (
    <div className="space-y-2">
      {spike && (
        <p className="rounded-xl border border-red-300 border-l-8 border-l-red-600 bg-red-50 px-4 py-3 text-red-950" role="status">
          {(() => {
            const times = Number.isFinite(spike.times)
              ? spike.times >= 10
                ? String(Math.round(spike.times))
                : spike.times.toFixed(1)
              : null
            const week = weekLabel(spike.latest.week_start)
            const reports = spike.metric === 'report_count'
            return getLang() === 'hi' ? (
              <>
                <span className="font-semibold">
                  सबसे नए हफ़्ते ({week} से शुरू) में {reports ? 'रिपोर्टें' : 'गंभीर रिपोर्टें'} अचानक बढ़ीं:
                </span>{' '}
                {spike.value} {reports ? 'रिपोर्टें' : 'गंभीर रिपोर्टें'},{' '}
                {times ? `पहले के हफ़्तों के औसत से लगभग ${times}×` : 'जबकि पहले के हफ़्तों में एक भी नहीं थी'}। अचानक बढ़ोतरी
                विशेषज्ञों के लिए ध्यान से देखने की वजह है, किसी समस्या का सबूत नहीं।
              </>
            ) : (
              <>
                <span className="font-semibold">
                  {reports ? 'Reports' : 'Serious reports'} jumped in the latest week (week of {week}):
                </span>{' '}
                {spike.value} {reports ? 'reports' : 'serious reports'},{' '}
                {times ? `about ${times}× the average of the weeks before` : 'after weeks with none'}. A sudden rise is a
                reason for experts to look closer, not proof of a problem.
              </>
            )
          })()}
        </p>
      )}
      <div ref={ref} className="h-[320px] w-full" />
      {hidden.length > 0 && (
        <p className="text-slate-600">
          {tr(
            `Not shown to protect privacy (fewer than 5 reports): weeks of ${hidden.join(', ')}`,
            `निजता बचाने के लिए नहीं दिखाए (5 से कम रिपोर्टें): ${hidden.join(', ')} से शुरू होने वाले हफ़्ते`
          )}
        </p>
      )}
    </div>
  )
}
