import React, { useState } from 'react'
import { Header, NavTab } from './components/Header'
import { DrugLookupPage } from './pages/DrugLookupPage'
import { ObservatoryPage } from './pages/ObservatoryPage'
import { ReportIntakePage } from './pages/ReportIntakePage'
import { ValidationPage } from './pages/ValidationPage'

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('intake')
  // "Report it" on the lookup page opens the report form with that medicine already added.
  const [prefillMedicine, setPrefillMedicine] = useState<string | null>(null)

  const selectTab = (tab: NavTab) => {
    setActiveTab(tab)
    window.scrollTo({ top: 0 })
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A]">
      <Header activeTab={activeTab} onSelectTab={selectTab} />
      <main className="pb-16">
        {activeTab === 'intake' && (
          <ReportIntakePage prefillMedicine={prefillMedicine} onPrefillUsed={() => setPrefillMedicine(null)} />
        )}
        {activeTab === 'lookup' && (
          <DrugLookupPage
            onReport={(brand) => {
              setPrefillMedicine(brand)
              selectTab('intake')
            }}
          />
        )}
        {activeTab === 'observatory' && <ObservatoryPage />}
        {activeTab === 'validation' && <ValidationPage />}
      </main>
    </div>
  )
}

export default App
