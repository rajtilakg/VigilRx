import React from 'react'

export type NavTab = 'intake' | 'lookup' | 'observatory' | 'validation'

interface HeaderProps {
  activeTab: NavTab
  onSelectTab: (tab: NavTab) => void
}

const TABS: { id: NavTab; label: string }[] = [
  { id: 'intake', label: 'Report a problem' },
  { id: 'lookup', label: 'Look up a medicine' },
  { id: 'observatory', label: 'Safety trends' },
  { id: 'validation', label: 'How it works' },
]

export const Header: React.FC<HeaderProps> = ({ activeTab, onSelectTab }) => {
  return (
    <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F766E] font-bold text-white">
            VR
          </div>
          <div>
            <div className="text-lg font-bold leading-tight text-slate-900">VigilRx</div>
            <div className="text-sm text-slate-600">Medicine side-effect checker</div>
          </div>
        </div>

        <nav className="-mx-1 flex w-full gap-1 overflow-x-auto px-1 [scrollbar-width:none] sm:w-auto [&::-webkit-scrollbar]:hidden" aria-label="Main">
          {TABS.map((t) => {
            const active = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTab(t.id)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-11 shrink-0 whitespace-nowrap rounded-xl px-4 font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0F766E] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </nav>
      </div>
    </header>
  )
}
