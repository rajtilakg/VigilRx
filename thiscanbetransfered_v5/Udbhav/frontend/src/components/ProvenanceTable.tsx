import React from 'react'
import { ProvenanceItem } from '../lib/api'
import { StatusBadge } from './StatusBadge'

export const ProvenanceTable: React.FC<{ items: ProvenanceItem[] }> = ({ items }) => {
  if (!items.length) return null
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full table-fixed border-collapse text-left text-xs sm:text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="w-[24%] px-3 py-2.5">Source</th>
            <th className="w-[26%] px-3 py-2.5">Status</th>
            <th className="w-[34%] px-3 py-2.5">Detail</th>
            <th className="w-[16%] px-3 py-2.5">Freshness</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {items.map((item, idx) => (
            <tr key={`${item.source}-${idx}`} className="align-top">
              <td className="px-3 py-2.5 font-medium text-slate-900 break-words">
                <div>{item.source}</div>
                <div className="text-[11px] font-normal text-slate-500">{item.evidence_type}</div>
              </td>
              <td className="px-3 py-2.5">
                <StatusBadge
                  wrap
                  tone={
                    item.status.includes('Matched')
                      ? 'sage'
                      : item.status.includes('FAERS')
                        ? 'ochre'
                        : 'slate'
                  }
                >
                  {item.status}
                </StatusBadge>
              </td>
              <td className="px-3 py-2.5 text-slate-700 break-words">{item.detail}</td>
              <td className="px-3 py-2.5 text-[11px] text-slate-500 font-mono-num break-words">
                {item.retrieved_at || 'Local'}
                {item.is_cached ? ' (Cached)' : ' (Live)'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
