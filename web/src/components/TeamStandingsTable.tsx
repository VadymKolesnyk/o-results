import { fmtPts } from '../lib/results'
import type { EventDay, TeamStandingInfo, TeamStandingRow } from '../types'

const MEDAL = ['', 'gold', 'silver', 'bronze']

interface TabsProps {
  standings: TeamStandingInfo[]
  activeId: string
  onSelect: (id: string) => void
}

// Перемикач заліків (коли OrientPyx публікує кілька: «КЧУ дорослі», «КЧУ юніори»…)
// — у тому ж вигляді, що й вкладки груп. Один залік — вкладок немає.
export function StandingTabs({ standings, activeId, onSelect }: TabsProps) {
  if (standings.length < 2) return null
  return (
    <div className="tabs" id="tabs">
      {standings.map((s) => (
        <a
          key={s.id}
          className={s.id === activeId ? 'on' : ''}
          onClick={() => {
            if (s.id !== activeId) onSelect(s.id)
          }}
        >
          {s.name}
        </a>
      ))}
    </div>
  )
}

interface Props {
  info: TeamStandingInfo
  rows: TeamStandingRow[]
  eventDays: EventDay[]
  query: string
}

// «Командний залік»: команди заліку за всі зараховані дні — місце, команда,
// сума за кожен день, загальна сума. Місця й суми рахує OrientPyx (як у
// протоколі заліку), сайт лише показує їх у порядку ord. Команда поза
// конкурсом (oc) — «п/к» замість місця.
export function TeamStandingsTable({ info, rows, eventDays, query }: Props) {
  const q = query.trim().toLowerCase()
  const own = rows
    .filter((r) => r.standing_id === info.id)
    .sort((a, b) => a.ord - b.ord)
  const shown = q ? own.filter((r) => (r.team || '').toLowerCase().includes(q)) : own

  if (!shown.length) {
    const msg = q
      ? { title: 'Нічого не знайдено', sub: `За запитом «${query.trim()}» немає команд` }
      : { title: 'Командний залік ще порожній', sub: 'Очки з’являться після перших результатів' }
    return (
      <div className="empty">
        <div className="empty-title">{msg.title}</div>
        <div className="empty-sub">{msg.sub}</div>
      </div>
    )
  }

  // Підказка колонки дня — його підпис з event_days («30 травня»), якщо є.
  const labelOf = (day: number) => eventDays.find((d) => d.day === day)?.label || `День ${day}`

  return (
    <>
      <div className="ghead">
        <b>{info.name}</b> <span>командний залік · {info.days.length} дн.</span>
      </div>
      <div className="tbl-scroll">
        <table>
          <thead>
            <tr>
              <th className="rk">
                <span className="th-full">Місце</span>
                <span className="th-short">М</span>
              </th>
              <th>Команда</th>
              {info.days.map((d) => (
                <th key={d} className="pts" title={labelOf(d)}>
                  Д{d}
                </th>
              ))}
              <th className="total">Сума</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.team_key}>
                <td className="rk">
                  {r.rk ? (
                    <span className={MEDAL[r.rk] || ''}>{r.rk}</span>
                  ) : r.oc ? (
                    <span title="Поза конкурсом">п/к</span>
                  ) : (
                    '–'
                  )}
                </td>
                <td>{r.team || ''}</td>
                {info.days.map((d, i) => (
                  <td key={d} className="pts">
                    {fmtPts(r.days?.[i] ?? 0)}
                  </td>
                ))}
                <td className="total">{fmtPts(r.total ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
