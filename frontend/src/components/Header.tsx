import React from 'react'
import { setLang, tr, useLang } from '../lib/lang'

export type NavTab = 'home' | 'intake' | 'cabinet' | 'lookup' | 'observatory' | 'validation'

interface HeaderProps {
  activeTab: NavTab
  onSelectTab: (tab: NavTab) => void
}

const TABS: { id: NavTab; en: string; hi: string }[] = [
  { id: 'home', en: 'Home', hi: 'होम' },
  { id: 'intake', en: 'Report a problem', hi: 'परेशानी बताएँ' },
  { id: 'cabinet', en: 'My medicines', hi: 'मेरी दवाइयाँ' },
  { id: 'lookup', en: 'Look up a medicine', hi: 'दवा खोजें' },
  { id: 'observatory', en: 'Safety trends', hi: 'सुरक्षा रुझान' },
  { id: 'validation', en: 'How it works', hi: 'यह कैसे काम करता है' },
]

/** EN | हिंदी: one switch for the whole app, remembered on this device. */
const LangSwitch: React.FC = () => {
  const lang = useLang()
  return (
    <div role="group" aria-label="Language / भाषा" className="inline-flex shrink-0 rounded-xl border border-slate-300 bg-white p-1">
      {(
        [
          ['en', 'EN', 'English'],
          ['hi', 'हिंदी', 'हिंदी (Hindi)'],
        ] as const
      ).map(([id, label, name]) => (
        <button
          key={id}
          type="button"
          lang={id}
          aria-pressed={lang === id}
          aria-label={name}
          onClick={() => setLang(id)}
          className={`min-h-8 min-w-10 rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer sm:min-h-10 sm:min-w-12 sm:px-3 sm:text-sm ${
            lang === id ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export const Header: React.FC<HeaderProps> = ({ activeTab, onSelectTab }) => {
  useLang()
  return (
    <header className="no-print safe-top sticky top-0 z-30 border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-2 sm:px-6 sm:py-3 lg:px-8">
        {/* basis-0 + flex-1: the name shrinks (subtitle truncates) so the language switch stays on the first row, at the right. */}
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="flex min-w-0 flex-1 basis-0 items-center gap-2.5 text-left cursor-pointer sm:gap-3 xl:flex-none xl:basis-auto"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0F766E] text-sm font-bold text-white sm:h-10 sm:w-10 sm:text-base">
            VR
          </span>
          <span className="min-w-0">
            <span className="block text-base font-bold leading-tight text-slate-900 sm:text-lg">VigilRx</span>
            <span className="hidden text-sm leading-snug text-slate-600 sm:block">
              {tr('Medicine side-effect checker', 'दवा के साइड इफ़ेक्ट की जाँच')}
            </span>
          </span>
        </button>

        {/* Top right on every screen size; on phones and tablets the tabs get their own row below. */}
        <div className="xl:order-last">
          <LangSwitch />
        </div>

        <nav
          className="hidden md:flex order-last -mx-1 w-full items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none] xl:order-none xl:w-auto xl:flex-1 [&::-webkit-scrollbar]:hidden"
          aria-label={tr('Main', 'मुख्य')}
        >
          {TABS.map((t, idx) => {
            const active = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTab(t.id)}
                aria-current={active ? 'page' : undefined}
                className={`${idx === 0 ? 'xl:ml-auto ' : ''}min-h-10 shrink-0 whitespace-nowrap rounded-xl px-3 text-sm font-medium transition-colors cursor-pointer 2xl:px-4 2xl:text-base ${
                  active ? 'bg-[#0F766E] text-white' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {tr(t.en, t.hi)}
              </button>
            )
          })}
        </nav>
      </div>
    </header>
  )
}
