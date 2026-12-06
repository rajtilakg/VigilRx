import React from 'react'
import type { NavTab } from './Header'

const STEPS: { n: number; verb: string; tab: NavTab; tabLabel: string }[] = [
  { n: 1, verb: 'Prevent', tab: 'cabinet', tabLabel: 'My medicines' },
  { n: 2, verb: 'Report & guide', tab: 'intake', tabLabel: 'Report a problem' },
  { n: 3, verb: 'Detect spikes', tab: 'observatory', tabLabel: 'Safety trends' },
]

/** The whole loop in one glance (readable from the back of a hall); each step opens its tab. */
export const LoopStrip: React.FC<{ activeTab: NavTab; onSelectTab: (tab: NavTab) => void }> = ({
  activeTab,
  onSelectTab,
}) => (
  <nav aria-label="How VigilRx works in 3 steps" className="no-print border-b border-slate-200 bg-slate-50">
    <ol className="mx-auto grid max-w-7xl grid-cols-3 gap-1.5 px-2 py-2 sm:gap-3 sm:px-6 lg:px-8">
      {STEPS.map((s) => {
        const active = activeTab === s.tab
        return (
          <li key={s.n} className="min-w-0">
            <button
              type="button"
              onClick={() => onSelectTab(s.tab)}
              aria-current={active ? 'step' : undefined}
              className={`flex h-full min-h-12 w-full items-center gap-2 rounded-xl border-2 px-2 py-1.5 text-left transition-colors cursor-pointer sm:gap-3 sm:px-3 ${
                active
                  ? 'border-[#0F766E] bg-white text-slate-900'
                  : 'border-transparent text-slate-700 hover:border-slate-300 hover:bg-white'
              }`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold sm:h-8 sm:w-8 sm:text-base ${
                  active ? 'bg-[#0F766E] text-white' : 'bg-slate-300 text-slate-900'
                }`}
                aria-hidden="true"
              >
                {s.n}
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block text-sm font-bold sm:text-base">{s.verb}</span>
                <span className="hidden text-sm text-slate-600 sm:block">{s.tabLabel}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  </nav>
)
