import React from 'react'
import { BarChart3, ClipboardPlus, Home, Pill, Search, type LucideIcon } from 'lucide-react'
import { tr, useLang } from '../lib/lang'
import { type NavTab } from './Header'

interface BottomNavProps {
  activeTab: NavTab
  onSelectTab: (tab: NavTab) => void
}

const MOBILE_TABS: { id: NavTab; en: string; hi: string; Icon: LucideIcon }[] = [
  { id: 'home', en: 'Home', hi: 'होम', Icon: Home },
  { id: 'intake', en: 'Report', hi: 'बताएँ', Icon: ClipboardPlus },
  { id: 'cabinet', en: 'Medicines', hi: 'दवाइयाँ', Icon: Pill },
  { id: 'lookup', en: 'Look up', hi: 'खोजें', Icon: Search },
  { id: 'observatory', en: 'Trends', hi: 'रुझान', Icon: BarChart3 },
]

/** Fixed bottom navigation bar shown only on small mobile viewports (< md). */
export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onSelectTab }) => {
  useLang()

  return (
    <div className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden safe-bottom">
      <nav
        aria-label={tr('Mobile navigation', 'मोबाइल नेविगेशन')}
        className="mx-auto grid max-w-lg grid-cols-5"
      >
        {MOBILE_TABS.map(({ id, en, hi, Icon }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] leading-tight transition-colors cursor-pointer ${
                active ? 'font-semibold text-[#0F766E]' : 'font-medium text-slate-600'
              }`}
            >
              <span
                className={`inline-flex items-center justify-center rounded-full px-2.5 py-0.5 ${
                  active ? 'bg-teal-50' : ''
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="truncate leading-tight">{tr(en, hi)}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
