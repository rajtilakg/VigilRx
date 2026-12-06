import React from 'react'

type Tone = 'teal' | 'sage' | 'ochre' | 'crimson' | 'slate'

const TONE_CLASSES: Record<Tone, string> = {
  teal: 'bg-teal-50 text-[#0F766E] border-teal-200',
  sage: 'bg-emerald-50 text-[#15803D] border-emerald-200',
  ochre: 'bg-amber-50 text-[#B45309] border-amber-200',
  crimson: 'bg-red-50 text-[#B91C1C] border-red-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
}

export const StatusBadge: React.FC<{
  tone: Tone
  wrap?: boolean
  children: React.ReactNode
}> = ({ tone, wrap = false, children }) => (
  <span
    className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-medium ${
      wrap ? 'whitespace-normal text-left leading-snug' : 'whitespace-nowrap'
    } ${TONE_CLASSES[tone]}`}
  >
    {children}
  </span>
)
