// Чиста логіка, портована 1:1 з online/results.html: сортування, форматування
// балів, перелік груп, підпис дня, фільтр пошуку та агрегація режиму «Сума».

import { STATUS_ORDER } from '../types'
import type { EventDay, GroupRow, ResultRow } from '../types'

// Номер для показу. Учасника без стартового номера OrientPyx публікує під від'ємним
// bib (сталий ключ із його id) — такий номер не показуємо і не шукаємо.
export function fmtBib(bib: number | null | undefined): string {
  return bib != null && bib > 0 ? String(bib) : ''
}

// Бали завжди з 2 знаками після коми: 100.00, 87.30, 95.42.
export function fmtPts(p: number | null | undefined): string {
  const n = Number(p)
  if (!isFinite(n)) return ''
  return n.toFixed(2)
}

// Відставання від лідера у форматі +M:SS (або +H:MM:SS). 0 → порожньо (сам лідер).
export function fmtGap(deltaSec: number | null | undefined): string {
  const n = Number(deltaSec)
  if (!isFinite(n) || n <= 0) return ''
  const h = Math.floor(n / 3600)
  const m = Math.floor((n % 3600) / 60)
  const s = Math.floor(n % 60)
  const ss = String(s).padStart(2, '0')
  if (h > 0) return `+${h}:${String(m).padStart(2, '0')}:${ss}`
  return `+${m}:${ss}`
}

// Порядок у групі: фініш (за місцем/часом) → finished_pending (за часом) →
// зняті (за результат-часом, потім за часом старту) → решта (за часом старту).
export function cmp(a: ResultRow, b: ResultRow): number {
  const sa = STATUS_ORDER[a.status] ?? 9
  const sbb = STATUS_ORDER[b.status] ?? 9
  if (sa !== sbb) return sa - sbb
  if (a.status === 'finished') {
    if (a.rk && b.rk) return a.rk - b.rk
    return (a.result_seconds ?? 1e9) - (b.result_seconds ?? 1e9)
  }
  if (a.status === 'finished_pending') // ще без місця — за часом
    return (a.result_seconds ?? 1e9) - (b.result_seconds ?? 1e9)
  if (a.status === 'dsq') {
    // Зняті: спершу за результат-часом (без часу — в кінець), потім за стартом.
    const ta = a.result_seconds ?? 1e9
    const tb = b.result_seconds ?? 1e9
    if (ta !== tb) return ta - tb
    return (a.start_time || '').localeCompare(b.start_time || '')
  }
  return (a.start_time || '').localeCompare(b.start_time || '')
}

// Вкладки = групи дня з таблиці groups у порядку ord (як у програмі, що публікує);
// за однакового ord — за алфавітом (українська локаль). У «Сумі» група з кількох
// днів стоїть за найменшим своїм ord.
export function groupNames(groups: GroupRow[]): string[] {
  const ord = new Map<string, number>()
  for (const g of groups) {
    const o = g.ord ?? Number.MAX_SAFE_INTEGER
    const prev = ord.get(g.name)
    if (prev === undefined || o < prev) ord.set(g.name, o)
  }
  return [...ord.keys()].sort(
    (a, b) => ord.get(a)! - ord.get(b)! || a.localeCompare(b, 'uk'),
  )
}

// Повний підпис дня (широкі екрани): «День 1 · Спринт» або «День 1».
export function dayLabel(d: EventDay): string {
  return d.label ? `День ${d.day} · ${d.label}` : `День ${d.day}`
}

// Короткий підпис дня (вузькі екрани): «День 1». Мітку дня (label) опускаємо —
// вона надто довга для маленької кнопки, лишаємо тільки «День N».
export function dayLabelShort(d: EventDay): string {
  return `День ${d.day}`
}

// Фільтр пошуку: ПІБ / команда / клуб / регіон / номер (lowercase substring).
export function matchesQuery(r: ResultRow, q: string): boolean {
  if (!q) return true
  return (
    (r.full_name || '').toLowerCase().includes(q) ||
    (r.team || '').toLowerCase().includes(q) ||
    (r.club || '').toLowerCase().includes(q) ||
    (r.region || '').toLowerCase().includes(q) ||
    fmtBib(r.bib).includes(q)
  )
}

// --- Режим «Сума» -----------------------------------------------------
// Учасник = bib у межах активної групи. Колонки: місце | ПІБ | № | команда |
// [День N: місце · час · бали] × дні | Сума балів.
export interface SummaryPerson {
  bib: number
  name: string
  team: string
  club: string
  region: string
  byDay: Record<number, ResultRow>
  total: number
}

// К-ть «результатів» учасника: дні, де він фінішував (не зняття/не-старт).
function finishCount(p: SummaryPerson): number {
  let n = 0
  for (const day in p.byDay) {
    const s = p.byDay[day].status
    if (s === 'finished' || s === 'finished_pending') n++
  }
  return n
}

// Як рахувати рівну суму (display_config.priorityDay / noPriorityDay від OrientPyx).
export interface SummaryTieBreak {
  priorityDay?: number | null
  noPriorityDay?: boolean
}

// Пріоритетний день — лише якщо він є серед днів заліку.
function priorityOf(tb: SummaryTieBreak, days: number[]): number | null {
  const d = tb.priorityDay
  return d != null && days.includes(d) ? d : null
}

// Бали в сотих: суми дробових балів (87.3 + 12.7) порівнюємо без похибки float.
const cents = (x: number) => Math.round(x * 100)

function dayPoints(p: SummaryPerson, day: number): number {
  return Number(p.byDay[day]?.points) || 0
}

const byName = (a: SummaryPerson, b: SummaryPerson) =>
  (a.name || '').localeCompare(b.name || '', 'uk')

// Сортування заліку «Сума» з тай-брейком за рівної суми балів:
//   1) більша сума балів;
//   «Без пріоритету» (noPriorityDay) — далі лише за алфавітом, місце спільне;
//   2) більше результатів (фінішів, не DSQ);
//   3) з пріоритетним днем (priorityDay) — як у протоколі по сумі днів OrientPyx:
//      більше балів того дня, далі за алфавітом (рівні ділять місце);
//      без нього — від останнього дня до першого: більше балів того дня, а за
//      рівних — краще місце того дня;
//   4) у крайньому разі — за алфавітом (ПіБ).
export function compareSummary(
  a: SummaryPerson,
  b: SummaryPerson,
  days: number[],
  tb: SummaryTieBreak = {},
): number {
  const ta = cents(a.total)
  const tbt = cents(b.total)
  if (tbt !== ta) return tbt - ta // більша сума — вище
  if (tb.noPriorityDay) return byName(a, b)

  const fa = finishCount(a)
  const fb = finishCount(b)
  if (fb !== fa) return fb - fa // більше результатів — вище

  const pd = priorityOf(tb, days)
  if (pd != null) {
    const pa = cents(dayPoints(a, pd))
    const pb = cents(dayPoints(b, pd))
    if (pb !== pa) return pb - pa // більше балів у пріоритетний день — вище
    return byName(a, b)
  }

  // Від останнього дня до першого: спершу бали, потім місце того ж дня.
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i]
    const ra = a.byDay[d]
    const rb = b.byDay[d]
    const pa = Number(ra?.points) || 0
    const pb = Number(rb?.points) || 0
    if (pb !== pa) return pb - pa // більше балів — вище
    const pla = ra?.rk ?? Number.MAX_SAFE_INTEGER
    const plb = rb?.rk ?? Number.MAX_SAFE_INTEGER
    if (pla !== plb) return pla - plb // краще (менше) місце — вище
  }

  // Усе однакове — за алфавітом ПІБ (українська локаль).
  return byName(a, b)
}

// Місця заліку «Сума». За правилом протоколу (пріоритетний день або «Без пріоритету»)
// рівні на всіх його ключах ділять місце; за типовим правилом сайту місця йдуть підряд.
export function rankSummary(
  people: SummaryPerson[],
  days: number[],
  tb: SummaryTieBreak = {},
): { p: SummaryPerson; rank: number }[] {
  const sorted = [...people].sort((a, b) => compareSummary(a, b, days, tb))
  const pd = priorityOf(tb, days)
  const shares = !!tb.noPriorityDay || pd != null
  const same = (a: SummaryPerson, b: SummaryPerson) =>
    cents(a.total) === cents(b.total) &&
    (!!tb.noPriorityDay ||
      (finishCount(a) === finishCount(b) &&
        cents(dayPoints(a, pd!)) === cents(dayPoints(b, pd!))))
  const ranked: { p: SummaryPerson; rank: number }[] = []
  sorted.forEach((p, i) => {
    const rank =
      shares && i > 0 && same(sorted[i - 1], p) ? ranked[i - 1].rank : i + 1
    ranked.push({ p, rank })
  })
  return ranked
}

// allResults уже містить лише активну групу (запит у sum-режимі фіксує grp),
// тож тут не фільтруємо за групою — просто агрегуємо по bib через усі дні.
export function aggregateSummary(allResults: ResultRow[]): SummaryPerson[] {
  const m = new Map<number, SummaryPerson>()
  for (const r of allResults) {
    if (!m.has(r.bib))
      m.set(r.bib, {
        bib: r.bib,
        name: r.full_name || '',
        team: r.team || '',
        club: r.club || '',
        region: r.region || '',
        byDay: {},
        total: 0,
      })
    const p = m.get(r.bib)!
    p.byDay[r.day] = r
    // Найсвіжіше ПІБ/регіон/клуб беремо з будь-якого дня (можуть бути порожні).
    if (r.full_name) p.name = r.full_name
    if (r.team) p.team = r.team
    if (r.club) p.club = r.club
    if (r.region) p.region = r.region
    p.total += Number(r.points) || 0 // бали є лише у фінішерів; решта — 0
  }
  return [...m.values()]
}

// Перелік днів за порядком (із event_days; запасний варіант — з даних).
export function summaryDays(
  eventDays: EventDay[],
  allResults: ResultRow[],
  fallbackDay: number,
): number[] {
  let days = eventDays.length
    ? eventDays.map((d) => d.day)
    : [...new Set(allResults.map((r) => r.day))].sort((a, b) => a - b)
  if (!days.length) days = [fallbackDay]
  return days
}

export function matchesPersonQuery(p: SummaryPerson, q: string): boolean {
  if (!q) return true
  return (
    (p.name || '').toLowerCase().includes(q) ||
    (p.team || '').toLowerCase().includes(q) ||
    (p.club || '').toLowerCase().includes(q) ||
    (p.region || '').toLowerCase().includes(q) ||
    fmtBib(p.bib).includes(q)
  )
}
