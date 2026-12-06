import React, { useEffect, useRef } from 'react'
import echarts from '../lib/echartsCore'
import { SignalRecord } from '../lib/api'
import { plainSymptom } from '../lib/plainLanguage'
import { PRIORITY_TEXT, STABILITY_TEXT, formatPOrQ, saltTitle } from '../lib/signalWords'
import { num, tr } from '../lib/lang'

interface SignalVolcanoChartProps {
  signals: SignalRecord[]
  onSelectSignal: (sig: SignalRecord) => void
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const SignalVolcanoChart: React.FC<SignalVolcanoChartProps> = ({ signals, onSelectSignal }) => {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!containerRef.current || !signals.length) return
    const chart = echarts.init(containerRef.current)

    const isNarrow = containerRef.current.clientWidth < 460
    const labeledIds = new Set<string>()
    if (!isNarrow) {
      const usedCoords = new Set<string>()
      const rankedForLabels = [...signals]
        .filter((s) => s.triage_priority === 'high' || (s.triage_priority === 'medium' && s.ic_025 > 0.5))
        .sort((a, b) => b.ic_025 - a.ic_025 || b.prr - a.prr)
      for (const s of rankedForLabels) {
        const lx = Math.round(Math.log2(Math.max(s.prr, 0.25)) * 1.5)
        const ly = Math.round(s.ic_025 * 1.5)
        const coordKey = `${lx}:${ly}`
        if (usedCoords.has(coordKey)) continue
        usedCoords.add(coordKey)
        labeledIds.add(s.signal_id)
        if (labeledIds.size >= 4) break
      }
    }

    const points = signals.map((s) => {
      const log2Prr = Number(Math.log2(Math.max(s.prr, 0.25)).toFixed(2))
      const color =
        s.triage_priority === 'high' ? '#B91C1C' : s.triage_priority === 'medium' ? '#D97706' : '#0F766E'
      const plain = plainSymptom(s.meddra_pt)
      const shortDrug = saltTitle(s.display_salt).split(' ')[0]
      const shortSym = plain.length > 16 ? `${plain.slice(0, 15)}…` : plain
      return {
        value: [log2Prr, s.ic_025, s.report_count],
        name: `${saltTitle(s.display_salt)} → ${plain}`,
        signal: s,
        itemStyle: {
          color,
          opacity: s.evidence_stability === 'limited' ? 0.65 : 0.88,
          borderColor: '#FFFFFF',
          borderWidth: 1.5,
        },
        label: {
          show: labeledIds.has(s.signal_id),
          position: 'top',
          distance: 6,
          formatter: `${shortDrug} · ${shortSym}`,
          color: '#334155',
          fontSize: 11,
          fontWeight: 600,
          backgroundColor: 'rgba(255,255,255,0.85)',
          padding: [1, 4],
          borderRadius: 4,
        },
      }
    })

    const maxX = Math.max(2.5, ...points.map((p) => p.value[0])) + (isNarrow ? 0.6 : 1.1)
    const minX = Math.min(0, ...points.map((p) => p.value[0])) - 0.4
    const maxY = Math.max(1.5, ...points.map((p) => p.value[1])) + 0.6

    chart.setOption({
      animationDuration: 350,
      grid: { left: 54, right: 28, top: 30, bottom: 52, containLabel: false },
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: '#FFFFFF',
        borderColor: '#CBD5E1',
        borderWidth: 1,
        padding: [10, 12],
        textStyle: { color: '#0F172A', fontSize: 12 },
        formatter: (params: any) => {
          const s: SignalRecord = params.data.signal
          const plain = plainSymptom(s.meddra_pt)
          const stab = s.evidence_stability ? STABILITY_TEXT[s.evidence_stability].label : ''
          return [
            `<div style="font-weight:700;margin-bottom:4px;">${esc(saltTitle(s.display_salt))} → ${esc(plain)}</div>`,
            plain.toLowerCase() !== s.meddra_pt.toLowerCase()
              ? `<div style="color:#64748B;font-size:11px;margin-bottom:4px;">MedDRA: ${esc(s.meddra_pt)}</div>`
              : '',
            `<div>${esc(tr('Reports', 'रिपोर्टें'))}: <b>${num(s.report_count)}</b>${s.expected_count ? ` (${esc(tr('expected', 'अपेक्षित'))} ${s.expected_count})` : ''}</div>`,
            `<div>PRR: <b>${s.prr}×</b> (95% CI ${s.prr_ci_lower}–${s.prr_ci_upper})</div>`,
            `<div>IC₀₂₅: <b>${s.ic_025 > 0 ? `+${s.ic_025}` : s.ic_025}</b>${s.fdr_q_value != null ? ` · FDR q: <b>${esc(formatPOrQ(s.fdr_q_value))}</b>` : ''}</div>`,
            stab ? `<div style="margin-top:4px;color:#0F766E;font-weight:600;">${esc(stab)}</div>` : '',
            `<div style="color:#475569;margin-top:2px;font-size:11px;">${esc(s.expectedness_status)}</div>`,
          ]
            .filter(Boolean)
            .join('')
        },
      },
      xAxis: {
        name: tr('Reporting ratio (PRR, log scale) →', 'रिपोर्टिंग अनुपात (PRR, log पैमाना) →'),
        nameLocation: 'middle',
        nameGap: 32,
        nameTextStyle: { color: '#475569', fontSize: 11 },
        type: 'value',
        min: Number(minX.toFixed(1)),
        max: Number(maxX.toFixed(1)),
        splitLine: { lineStyle: { color: '#F1F5F9' } },
        axisLabel: {
          color: '#475569',
          fontSize: 11,
          formatter: (val: number) => {
            const prrVal = Math.pow(2, val)
            return prrVal >= 10 ? `${Math.round(prrVal)}×` : prrVal >= 1 ? `${Math.round(prrVal * 10) / 10}×` : `${prrVal.toFixed(1)}×`
          },
        },
      },
      yAxis: {
        name: tr('Certainty (IC₀₂₅)', 'निश्चितता (IC₀₂₅)'),
        nameLocation: 'middle',
        nameGap: 36,
        nameRotate: 90,
        nameTextStyle: { color: '#475569', fontSize: 11 },
        type: 'value',
        max: Number(maxY.toFixed(1)),
        splitLine: { lineStyle: { color: '#F1F5F9' } },
        axisLabel: { color: '#475569', fontSize: 11 },
      },
      series: [
        {
          type: 'scatter',
          symbolSize: (val: number[]) => Math.max(11, Math.min(34, Math.sqrt(val[2]) * 4.4)),
          data: points,
          labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
          markArea: {
            silent: true,
            itemStyle: { color: 'rgba(15, 118, 110, 0.045)' },
            data: [[{ xAxis: 1, yAxis: 0 }, { xAxis: maxX, yAxis: maxY }]],
          },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed', color: '#94A3B8', width: 1.2 },
            label: { color: '#64748B', fontSize: 10, backgroundColor: '#FFFFFF', padding: [2, 4] },
            data: [
              { yAxis: 0, label: { formatter: 'IC₀₂₅ = 0', position: 'insideEndTop' } },
              { xAxis: 1, label: { formatter: 'PRR = 2×', position: 'insideEndTop' } },
            ],
          },
        },
      ],
    })

    chart.on('click', (params: any) => {
      if (params?.data?.signal) {
        onSelectSignal(params.data.signal)
      }
    })

    const handleResize = () => chart.resize()
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
      chart.dispose()
    }
  }, [signals, onSelectSignal])

  if (!signals.length) {
    return <p className="py-6 text-slate-700">{tr('No signals for these filters.', 'इन फ़िल्टरों के लिए कोई संकेत नहीं।')}</p>
  }

  return (
    <div className="space-y-2.5">
      {/* Theme-aligned legend: color = priority, circle size = report count */}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs text-slate-700 sm:text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#B91C1C]" />
            {PRIORITY_TEXT.high.label}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#D97706]" />
            {PRIORITY_TEXT.medium.label}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#0F766E]" />
            {PRIORITY_TEXT.low.label}
          </span>
        </div>
        <div className="flex items-center gap-2 text-slate-600">
          <span>{tr('Bubble size = reports:', 'गोले का आकार = रिपोर्टें:')}</span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full border border-slate-400 bg-slate-200" />5
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-3.5 w-3.5 rounded-full border border-slate-400 bg-slate-200" />25
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-5 w-5 rounded-full border border-slate-400 bg-slate-200" />100
          </span>
        </div>
      </div>

      <div ref={containerRef} className="h-[340px] w-full" />

      <p className="text-xs text-slate-600 sm:text-sm">
        {tr(
          'Shaded top-right area: signals above both PRR 2× and IC₀₂₅ > 0. Tap any bubble to open the full evidence.',
          'ऊपर-दाएँ छायांकित क्षेत्र: PRR 2× और IC₀₂₅ > 0 दोनों से ऊपर के संकेत। पूरे सबूत के लिए किसी भी गोले पर टैप करें।'
        )}
      </p>
    </div>
  )
}

export default SignalVolcanoChart
