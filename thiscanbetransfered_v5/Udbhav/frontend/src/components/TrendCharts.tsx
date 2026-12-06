import React, { useEffect, useRef, useState } from 'react'
import * as echarts from 'echarts'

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
            `Reports: ${row.report_count}`,
            `Serious: ${row.serious_count} (${row.serious_rate_pct}%)`,
            `Serious reports compared with the average place: <b>${row.serious_enrichment_vs_baseline}×</b>`,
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
  }, [data, metric])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-slate-600">
          {metric === 'enrichment'
            ? '1× means the same as the average place. Red bars are places with at least twice as many serious reports as usual.'
            : 'Big cities send more reports simply because more people live there.'}
        </p>
        <div className="inline-flex rounded-xl border border-slate-300 p-1" role="radiogroup" aria-label="What to show">
          <button
            type="button"
            role="radio"
            aria-checked={metric === 'enrichment'}
            onClick={() => setMetric('enrichment')}
            className={`min-h-10 rounded-lg px-3 cursor-pointer ${
              metric === 'enrichment' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            Serious reports vs average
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
            Number of reports
          </button>
        </div>
      </div>
      <div ref={ref} className="h-[320px] w-full" />
    </div>
  )
}

export const AgeTrendChart: React.FC<{ data: AgeItem[] }> = ({ data }) => {
  const ref = useRef<HTMLDivElement | null>(null)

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
          name: 'Reports',
          nameGap: 12,
          nameTextStyle: { color: '#475569', fontSize: 13 },
          splitLine: { lineStyle: { color: '#F1F5F9' } },
          axisLabel: { color: '#475569', fontSize: 13 },
        },
        {
          type: 'value',
          name: 'Serious',
          nameGap: 12,
          nameTextStyle: { color: '#475569', fontSize: 13 },
          max: 100,
          splitLine: { show: false },
          axisLabel: { color: '#475569', fontSize: 13, formatter: '{value}%' },
        },
      ],
      series: [
        {
          name: 'Reports',
          type: 'bar',
          barMaxWidth: 28,
          data: visible.map((d) => d.report_count),
          itemStyle: { color: '#CBD5E1', borderRadius: [4, 4, 0, 0] },
        },
        {
          name: 'Share that were serious',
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
  }, [data])

  const suppressedGroups = data.filter((d) => d.suppressed).map((d) => d.age_group)

  return (
    <div className="space-y-2">
      <div ref={ref} className="h-[320px] w-full" />
      {suppressedGroups.length > 0 && (
        <p className="text-slate-600">
          Not shown to protect privacy (fewer than 5 reports): {suppressedGroups.join(', ')}
        </p>
      )}
    </div>
  )
}
