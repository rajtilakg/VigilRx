import React from 'react'
import { ProvenanceItem } from '../lib/api'
import { StatusBadge } from './StatusBadge'
import { getLang, tr } from '../lib/lang'

// The server writes these source records in English; in Hindi the known patterns are rebuilt.
// Quoted label text (a "Snippet") stays as written in the English label.
const STATUS_HI: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Matched as '(.+)' \((.+)\)$/, (m) => `'${m[1]}' नाम से मिला (${m[2]})`],
  [/^Matched \((.+)\)$/, (m) => `मिला (${m[1]})`],
  [/^Drug indexed; reaction not listed$/, () => 'दवा दर्ज है; यह रिएक्शन दर्ज नहीं'],
  [/^Drug absent from 2015 SIDER index$/, () => 'दवा 2015 के SIDER में नहीं'],
  [/^Reference unavailable \(network\/API failure\)$/, () => 'स्रोत उपलब्ध नहीं (नेटवर्क/API की गड़बड़ी)'],
  [/^Reference unavailable$/, () => 'स्रोत उपलब्ध नहीं'],
  [/^Limited International Reference$/, () => 'अंतरराष्ट्रीय स्रोत सीमित'],
  [/^Label says to stop and get help$/, () => 'लेबल कहता है: दवा रोकें और मदद लें'],
  [/^Matched in Label Text$/, () => 'लेबल के टेक्स्ट में मिला'],
  [/^Not found in label text by synonym matcher$/, () => 'लेबल के टेक्स्ट में नहीं मिला'],
  [/^([\d,]+) US FAERS co-reports$/, (m) => `US FAERS में ${m[1]} साझा रिपोर्टें`],
]
const EVIDENCE_HI: Record<string, string> = {
  'Label-derived clinical trial reactions': 'लेबल से लिए गए क्लिनिकल ट्रायल के रिएक्शन',
  'US FDA Structured Product Label': 'US FDA का दवा लेबल',
  'US spontaneous post-marketing reports': 'US में बाज़ार में आने के बाद की रिपोर्टें',
  'US spontaneous post-marketing reports (not unique patients)':
    'US में बाज़ार में आने के बाद की रिपोर्टें (हर रिपोर्ट अलग मरीज़ नहीं)',
}
const DETAIL_HI: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Checked canonical moiety '(.+)' \(USAN '(.+)'\)\.$/, (m) => `मूल सामग्री '${m[1]}' (USAN '${m[2]}') जाँची गई।`],
  [/^openFDA label endpoint failed or timed out; cannot confirm label status\.$/, () => 'openFDA लेबल सेवा ने जवाब नहीं दिया; लेबल की स्थिति पक्की नहीं।'],
  [/^openFDA returned NOT_FOUND for '(.+)' \(no US FDA label indexed\)\.$/, (m) => `openFDA में '${m[1]}' का लेबल नहीं मिला (US FDA लेबल दर्ज नहीं)।`],
  [/^Searched adverse_reactions, warnings, and boxed_warning with SIDER LLT synonyms\.$/, () => 'adverse_reactions, warnings और boxed_warning में SIDER के पर्यायवाची शब्दों से खोजा गया।'],
  [/^openFDA FAERS pair query failed or timed out\.$/, () => 'openFDA FAERS की खोज ने जवाब नहीं दिया।'],
  [/^Exact pair query for USAN '(.+)' \+ '(.+)'\.$/, (m) => `USAN '${m[1]}' + '${m[2]}' की सटीक खोज।`],
  [/^Snippet: (.+)$/s, (m) => `लेबल से उद्धरण: ${m[1]}`],
]

function hiOf(text: string, rules: [RegExp, (m: RegExpMatchArray) => string][]): string {
  for (const [re, f] of rules) {
    const m = text.match(re)
    if (m) return f(m)
  }
  return text
}

export const ProvenanceTable: React.FC<{ items: ProvenanceItem[] }> = ({ items }) => {
  if (!items.length) return null
  const hi = getLang() === 'hi'
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full table-fixed border-collapse text-left text-xs sm:text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="w-[24%] px-3 py-2.5">{tr('Source', 'स्रोत')}</th>
            <th className="w-[26%] px-3 py-2.5">{tr('Status', 'स्थिति')}</th>
            <th className="w-[34%] px-3 py-2.5">{tr('Detail', 'विवरण')}</th>
            <th className="w-[16%] px-3 py-2.5">{tr('Freshness', 'ताज़गी')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {items.map((item, idx) => (
            <tr key={`${item.source}-${idx}`} className="align-top">
              <td className="px-3 py-2.5 font-medium text-slate-900 break-words">
                <div>{item.source}</div>
                <div className="text-[11px] font-normal text-slate-500">
                  {hi ? EVIDENCE_HI[item.evidence_type] ?? item.evidence_type : item.evidence_type}
                </div>
              </td>
              <td className="px-3 py-2.5">
                <StatusBadge
                  wrap
                  tone={item.status.includes('Matched') ? 'sage' : item.status.includes('FAERS') ? 'ochre' : 'slate'}
                >
                  {hi ? hiOf(item.status, STATUS_HI) : item.status}
                </StatusBadge>
              </td>
              <td className="px-3 py-2.5 text-slate-700 break-words">{hi ? hiOf(item.detail, DETAIL_HI) : item.detail}</td>
              <td className="px-3 py-2.5 text-[11px] text-slate-500 font-mono-num break-words">
                {item.retrieved_at === 'Local static release'
                  ? tr('Local static release', 'स्थानीय स्थिर रिलीज़')
                  : item.retrieved_at || tr('Local', 'स्थानीय')}
                {item.is_cached ? tr(' (Cached)', ' (सहेजा हुआ)') : tr(' (Live)', ' (लाइव)')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
