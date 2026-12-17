import { dayLabel, dayLabelShort } from '../lib/results'
import type { EventDay, EventRow } from '../types'

interface Props {
  eventDays: EventDay[]
  event: EventRow | null
  day: number
  sumMode: boolean
  teamMode: boolean
  onSelectDay: (day: number) => void
  onSelectSum: () => void
  onSelectTeam: () => void
}

// Динамічний перемикач днів — кнопки з event_days + (опційно) «Σ Сума» і
// «Командний залік» (коли OrientPyx публікує загальнокомандний залік).
export function DayBar({
  eventDays,
  event,
  day,
  sumMode,
  teamMode,
  onSelectDay,
  onSelectSum,
  onSelectTeam,
}: Props) {
  if (!eventDays.length) return <div className="day" id="days" />
  // За одного дня вкладки днів не показуємо (немає між чим перемикатись),
  // але кнопку «Сума» лишаємо, якщо залік увімкнено.
  const showDayTabs = eventDays.length > 1
  const hasTeamStandings = !!event?.display_config?.teamStandings?.length
  return (
    <div className="day" id="days">
      {showDayTabs &&
        eventDays.map((d) => (
          <button
            key={d.day}
            className={!sumMode && !teamMode && d.day === day ? 'on' : ''}
            onClick={() => onSelectDay(d.day)}
          >
            <span className="lbl-full">{dayLabel(d)}</span>
            <span className="lbl-short">{dayLabelShort(d)}</span>
          </button>
        ))}
      {event?.standings && (
        <button className={sumMode ? 'on' : ''} onClick={onSelectSum}>
          Сума
        </button>
      )}
      {hasTeamStandings && (
        <button className={teamMode ? 'on' : ''} onClick={onSelectTeam}>
          <span className="lbl-full">Командний залік</span>
          <span className="lbl-short">Команди</span>
        </button>
      )}
    </div>
  )
}
