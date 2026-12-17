import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { sb } from '../lib/supabase'
import { groupNames } from '../lib/results'
import { optionalResultColumns } from '../lib/columns'
import { FAV_GRP } from '../lib/favorites'
import { RES_COLS, RES_COLS_FAV, SYNC_COLS, GRP_COLS, RELAY_COLS, TEAM_STANDING_COLS } from '../types'
import type {
  EventRow,
  EventDay,
  GroupRow,
  ResultRow,
  RelayTeamRow,
  SyncRow,
  TeamStandingRow,
} from '../types'

// Авто-офлайн: якщо час останньої синхронізації не змінюється N опитувань
// поспіль — вважаємо змагання завершеним, спиняємо polling+realtime.
// Поновлення — лише перезавантаженням сторінки (F5).
const STALE_LIMIT = 4 // скільки опитувань поспіль без змін → офлайн
const STALE_MS = 5 * 60 * 1000 // остання зміна давніша за 5 хв → офлайн одразу
const POLL_MS = 10000

// Колонки запиту до results: з необов'язковими (extra — значення додаткових
// колонок, score — «Бали»), коли конфіг їх показує.
const withOpt = (cols: string, opt: string[]) => (opt.length ? `${cols},${opt.join(',')}` : cols)

interface Args {
  eventId: string
  day: number
  sumMode: boolean
  // «Командний залік»: замість результатів груп — рядки team_standings.
  teamMode: boolean
  activeGrp: string
  // Номери обраних учасників (bib). Потрібні, коли activeGrp === FAV_GRP:
  // тягнемо рядки всіх груп, відфільтровані за цими bib.
  favBibs: number[]
  // викликається після кожного load, щоб App міг узгодити активну групу
  onGroupsResolved: (names: string[]) => string
  // вмикається, коли event.standings === false (App має скинути sumMode)
  onStandingsOff: () => void
  // вмикається, коли display_config не має teamStandings (App має скинути teamMode)
  onTeamStandingsOff: () => void
}

export interface LiveState {
  event: EventRow | null
  eventDays: EventDay[]
  groups: GroupRow[]
  results: ResultRow[]
  allResults: ResultRow[]
  // Команди активної групи-естафети (relay_teams) за поточний день; порожньо
  // для звичайних груп, «Суми» й «Обраних».
  teams: RelayTeamRow[]
  // Рядки загальнокомандних заліків змагання (лише в режимі «Командний залік»).
  standings: TeamStandingRow[]
  offline: boolean
  loading: boolean
  error: string | null
}

export function useLiveResults(args: Args) {
  const {
    eventId,
    day,
    sumMode,
    activeGrp,
    favBibs,
    onGroupsResolved,
    onStandingsOff,
    onTeamStandingsOff,
    teamMode,
  } = args

  const [state, setState] = useState<LiveState>({
    event: null,
    eventDays: [],
    groups: [],
    results: [],
    allResults: [],
    teams: [],
    standings: [],
    offline: false,
    loading: true,
    error: null,
  })

  // Мутабельний стан, потрібний замиканням polling/realtime (без ререндерів).
  const offlineRef = useRef(false)
  const lastSyncRef = useRef<string | null>(null)
  const staleCountRef = useRef(0)
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const channelRef = useRef<RealtimeChannel | null>(null)

  // results.extra / results.score тягнемо лише коли конфіг показує додаткові
  // колонки / «Бали» (вмикає load() за display_config). Проєкт, створений до
  // такої колонки, відповідає на запит помилкою з її назвою — тоді повторюємо
  // без неї (без усіх, якщо назви в помилці немає) й до наступного load() не просимо.
  const optRef = useRef<string[]>([])
  const queryResults = useCallback(
    async (build: (opt: string[]) => PromiseLike<{ data: unknown; error: unknown }>) => {
      let opt = optRef.current
      let r = await build(opt)
      while (r.error && opt.length) {
        const msg = String((r.error as { message?: unknown }).message ?? '')
        const named = opt.filter((c) => msg.includes(c))
        opt = named.length ? opt.filter((c) => !named.includes(c)) : []
        optRef.current = opt
        r = await build(opt)
      }
      return r
    },
    [],
  )

  // Дзеркало вже завантажених рядків — щоб фоновий syncResults міг накласти
  // лише змінні поля на наявні (full_name/team/club/start_time лишаються).
  // У sum-режимі повний набір — allResults (усі дні), інакше — results.
  const rowsRef = useRef<{ results: ResultRow[]; allResults: ResultRow[] }>({
    results: [],
    allResults: [],
  })
  rowsRef.current = { results: state.results, allResults: state.allResults }

  // Останні значення керуючих параметрів — щоб таймер/realtime читали свіже.
  const argsRef = useRef({ eventId, day, sumMode, teamMode, activeGrp, favBibs })
  argsRef.current = { eventId, day, sumMode, teamMode, activeGrp, favBibs }
  const cbRef = useRef({ onGroupsResolved, onStandingsOff, onTeamStandingsOff })
  cbRef.current = { onGroupsResolved, onStandingsOff, onTeamStandingsOff }

  const setOffline = useCallback((v: boolean) => {
    offlineRef.current = v
    setState((s) => (s.offline === v ? s : { ...s, offline: v }))
  }, [])

  const goOffline = useCallback(() => {
    if (offlineRef.current) return
    setOffline(true)
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    if (channelRef.current) {
      sb.removeChannel(channelRef.current)
      channelRef.current = null
    }
  }, [setOffline])

  // (Пере)підписка на realtime + запасне опитування раз на 10 с.
  const startLive = useCallback(() => {
    if (!channelRef.current) {
      channelRef.current = sb
        .channel('live')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'results' },
          () => {
            // Фоновий апдейт — лише змінні поля (merge), без метаданих.
            if (!offlineRef.current) void syncResults()
          },
        )
        .subscribe()
    }
    if (!pollTimerRef.current) {
      pollTimerRef.current = setInterval(() => {
        // Фоновий polling — лише змінні поля (merge), без метаданих.
        if (!offlineRef.current) void syncResults()
      }, POLL_MS)
    }
    // syncResults визначено нижче — стабільне завдяки useCallback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Повернення в онлайн: знову вмикаємо realtime + опитування й скидаємо «застій».
  const goBackOnline = useCallback(() => {
    setOffline(false)
    staleCountRef.current = 0
    lastSyncRef.current = null
    startLive()
  }, [setOffline, startLive])

  // Стежимо за «свіжістю»: остання зміна давніша за пів години → офлайн.
  // Інакше — лічильник застою (updated_at не рухається N опитувань поспіль).
  const checkStale = useCallback(
    (allResults: ResultRow[], results: ResultRow[], teams: { updated_at: string }[] = []) => {
      // Група-естафета не має рядків results — свіжість беремо з її команд
      // (у «Командному заліку» — з рядків team_standings).
      const src: { updated_at: string }[] = allResults.length
        ? allResults
        : [...results, ...teams]
      const cur = src.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), '')
      if (!cur) return // ще немає даних — стан не чіпаємо

      const fresh = Date.now() - new Date(cur).getTime() <= STALE_MS
      if (!fresh) {
        goOffline()
        return
      }
      // Дані свіжі. Якщо були офлайн — пробуємо повернутись в онлайн.
      if (offlineRef.current) goBackOnline()

      if (lastSyncRef.current === null) {
        lastSyncRef.current = cur
        staleCountRef.current = 0
        return
      }
      if (cur === lastSyncRef.current) {
        if (++staleCountRef.current >= STALE_LIMIT) goOffline()
      } else {
        lastSyncRef.current = cur
        staleCountRef.current = 0
      }
    },
    [goOffline, goBackOnline],
  )

  // Рядки обраних учасників (FAV_GRP) із усіх груп. sum=false → лише поточний
  // день; sum=true → усі дні (для заліку «Сума»). Тягнемо grp, щоб знати групу
  // кожного. Порожній список обраних → без запиту.
  const fetchFavorites = useCallback(
    async (sum: boolean): Promise<ResultRow[]> => {
      const { eventId, day, favBibs } = argsRef.current
      if (!favBibs.length) return []
      const r = await queryResults((opt) => {
        let q = sb
          .from('results')
          .select(withOpt(RES_COLS_FAV, opt))
          .eq('event', eventId)
          .in('bib', favBibs)
        if (!sum) q = q.eq('day', day)
        return q
      })
      // Колонки — динамічний рядок, тож supabase не виводить тип рядка;
      // приводимо через unknown (дані відповідають ResultRow + grp).
      return r.error ? [] : ((r.data as unknown as ResultRow[]) || [])
    },
    [queryResults],
  )

  // Результати однієї групи поточного дня (лише потрібні колонки).
  // Псевдогрупа «Обрані» (FAV_GRP) делегується у fetchFavorites (поточний день).
  const fetchGroup = useCallback(
    async (grp: string): Promise<ResultRow[]> => {
      if (grp === FAV_GRP) return fetchFavorites(false)
      const { eventId, day } = argsRef.current
      const r = await queryResults((opt) =>
        sb
          .from('results')
          .select(withOpt(RES_COLS, opt))
          .eq('event', eventId)
          .eq('day', day)
          .eq('grp', grp),
      )
      return r.error ? [] : ((r.data as unknown as ResultRow[]) || [])
    },
    [fetchFavorites, queryResults],
  )

  // Команди групи-естафети поточного дня. Таблиці relay_teams може не бути
  // (проєкт без естафет) — помилку запиту тихо трактуємо як «команд немає».
  const fetchTeams = useCallback(async (grp: string): Promise<RelayTeamRow[]> => {
    if (!grp || grp === FAV_GRP) return []
    const { eventId, day } = argsRef.current
    const r = await sb
      .from('relay_teams')
      .select(RELAY_COLS)
      .eq('event', eventId)
      .eq('day', day)
      .eq('grp', grp)
    return r.error ? [] : ((r.data as unknown as RelayTeamRow[]) || [])
  }, [])

  // Рядки загальнокомандних заліків змагання (їх мало — усі одним запитом).
  // Таблиці team_standings може не бути (старий проєкт) — помилку тихо
  // трактуємо як «заліку немає»; null — помилка, щоб фоновий sync не стирав показане.
  const fetchStandings = useCallback(async (): Promise<TeamStandingRow[] | null> => {
    const { eventId } = argsRef.current
    const r = await sb
      .from('team_standings')
      .select(TEAM_STANDING_COLS)
      .eq('event', eventId)
      .order('ord')
    return r.error ? null : ((r.data as unknown as TeamStandingRow[]) || [])
  }, [])

  // showLoading=true піднімає спінер на час запиту — для «навігаційних»
  // перезапитів (перше завантаження, зміна дня/режиму). Фоновий polling/realtime
  // викликає load() без прапорця, щоб не блимати поверх уже показаних даних.
  const load = useCallback(async (showLoading = false) => {
    const { eventId, day, sumMode, teamMode } = argsRef.current
    if (!eventId) {
      setState((s) => ({ ...s, loading: false, error: 'no-event' }))
      return
    }
    if (showLoading) setState((s) => (s.loading ? s : { ...s, loading: true }))

    // Легкі метадані: групи, саме змагання, дні.
    // У режимі «Сума» вкладки = об'єднання груп УСІХ днів: група могла бігти
    // не кожен день, а залік однаково рахується за всі дні. Поза «Сумою» —
    // лише групи поточного дня.
    let qGrp = sb.from('groups').select(GRP_COLS).eq('event', eventId)
    if (!sumMode) qGrp = qGrp.eq('day', day)
    const [rGrp, rEv, rDays] = await Promise.all([
      qGrp,
      sb.from('events').select('id,title,subtitle,standings,points,display_config').eq('id', eventId).maybeSingle(),
      sb.from('event_days').select('day,label,ord').eq('event', eventId).order('ord'),
    ])
    const err = rGrp.error || rEv.error || rDays.error
    if (err) {
      setState((s) => ({ ...s, loading: false, error: err.message }))
      return
    }

    const groups = (rGrp.data as GroupRow[]) || []
    const event = (rEv.data as EventRow) || null
    const eventDays = (rDays.data as EventDay[]) || []
    optRef.current = optionalResultColumns(event?.display_config)

    // Залік доступний лише коли увімкнено standings — інакше скидаємо режим.
    let effSum = sumMode
    if (!event?.standings) {
      effSum = false
      cbRef.current.onStandingsOff()
    }

    // «Командний залік» — лише коли OrientPyx оголосив заліки в display_config.
    const effTeam = teamMode && !!event?.display_config?.teamStandings?.length
    if (teamMode && !effTeam) cbRef.current.onTeamStandingsOff()
    if (effTeam) {
      const standings = (await fetchStandings()) ?? []
      checkStale([], [], standings)
      setState({
        event,
        eventDays,
        groups,
        results: [],
        allResults: [],
        teams: [],
        standings,
        offline: offlineRef.current,
        loading: false,
        error: null,
      })
      return
    }

    // Визначаємо активну групу ДО завантаження її результатів.
    const names = groupNames(groups)
    const grp = cbRef.current.onGroupsResolved(names)

    let allResults: ResultRow[] = []
    let results: ResultRow[] = []
    let teams: RelayTeamRow[] = []
    if (effSum && grp === FAV_GRP) {
      // «Обрані» + «Сума»: залік за всі дні для обраних bib (з усіх груп).
      allResults = await fetchFavorites(true)
      results = allResults.filter((r) => r.day === day)
    } else if (effSum) {
      // Режим «Сума»: тягнемо лише активну групу, але за ВСІ дні.
      const rAll = await queryResults((opt) =>
        sb.from('results').select(withOpt(RES_COLS, opt)).eq('event', eventId).eq('grp', grp),
      )
      allResults = rAll.error ? [] : ((rAll.data as unknown as ResultRow[]) || [])
      results = allResults.filter((r) => r.day === day)
    } else {
      // Звичайна група або «Обрані» за день (fetchGroup розрізняє FAV_GRP).
      // Паралельно — команди, якщо група естафетна (для інших — порожньо).
      if (grp) {
        [results, teams] = await Promise.all([fetchGroup(grp), fetchTeams(grp)])
      }
    }

    checkStale(allResults, results, teams)
    setState({
      event,
      eventDays,
      groups,
      results,
      allResults,
      teams,
      standings: [],
      offline: offlineRef.current,
      loading: false,
      error: null,
    })
  }, [checkStale, fetchGroup, fetchFavorites, fetchTeams, fetchStandings, queryResults])

  // Фонове оновлення (polling/realtime): тягнемо ЛИШЕ змінні поля (SYNC_COLS)
  // активної групи й накладаємо їх на вже завантажені рядки — сталі поля
  // (ПІБ/команда/клуб/час старту) не перезапитуємо. Метадані теж не чіпаємо.
  // Нові учасники (bib, якого ще нема локально) приходять без сталих полів —
  // для них робимо разовий повний дозапит (RES_COLS) лише по їхніх bib.
  const syncResults = useCallback(async () => {
    const { eventId, day, sumMode, teamMode, activeGrp: grp, favBibs } = argsRef.current
    if (!eventId) return
    if (teamMode) {
      // «Командний залік»: рядків мало — перечитуємо цілими (свіжість — за updated_at).
      const standings = await fetchStandings()
      if (!standings) return // тихо: фоновий sync не показує помилок
      checkStale([], [], standings)
      setState((s) => ({ ...s, standings, offline: offlineRef.current }))
      return
    }
    if (!grp) return

    const fav = grp === FAV_GRP
    if (fav && !favBibs.length) {
      // Обраних немає — нема чого синхронізувати; тримаємо порожній список.
      setState((s) =>
        s.results.length ? { ...s, results: [], allResults: [] } : s,
      )
      return
    }
    // Залік (за всі дні) — застосовуємо й до «Обраних» (тоді agg по bib),
    // і до звичайної групи. effSum керує наявністю фільтра за днем.
    const effSum = sumMode
    // Колонки повного дозапиту: для «Обраних» тягнемо ще й grp.
    const fullCols = fav ? RES_COLS_FAV : RES_COLS

    // 1) Тягнемо лише змінні поля (з extra / score, коли конфіг показує
    // додаткові колонки / «Бали»: їхні значення теж змінюються). У sum-режимі — за всі дні, інакше —
    // поточний. Для «Обраних» — без grp-фільтра, за списком bib; решта — за grp.
    const syncQuery = (opt: string[]) => {
      let q = sb.from('results').select(withOpt(SYNC_COLS, opt)).eq('event', eventId)
      q = fav ? q.in('bib', favBibs) : q.eq('grp', grp)
      if (!effSum) q = q.eq('day', day)
      return q
    }
    // Команди естафети (лише день, не «Обрані») — цілими рядками: їх мало.
    const [rSync, teams] = await Promise.all([
      queryResults(syncQuery),
      !effSum && !fav ? fetchTeams(grp) : Promise.resolve<RelayTeamRow[]>([]),
    ])
    if (rSync.error) return // тихо: фоновий sync не показує помилок
    const syncRows = (rSync.data as unknown as SyncRow[]) || []

    // 2) Індекс наявних повних рядків за ключем (bib,day).
    const prevFull = effSum
      ? rowsRef.current.allResults
      : rowsRef.current.results
    const key = (bib: number, d: number) => `${bib}|${d}`
    const prevByKey = new Map(prevFull.map((r) => [key(r.bib, r.day), r]))

    // 3) Накладаємо змінні поля на наявні; невідомі bib (нові) — у fallback.
    const merged: ResultRow[] = []
    const missing: SyncRow[] = []
    for (const s of syncRows) {
      const prev = prevByKey.get(key(s.bib, s.day))
      if (prev) merged.push({ ...prev, ...s })
      else missing.push(s)
    }

    // 4) Fallback: для нових учасників один повний запит саме по їхніх bib.
    if (missing.length) {
      const bibs = [...new Set(missing.map((m) => m.bib))]
      const rFull = await queryResults((opt) => {
        let fq = sb
          .from('results')
          .select(withOpt(fullCols, opt))
          .eq('event', eventId)
          .in('bib', bibs)
        if (!fav) fq = fq.eq('grp', grp)
        if (!effSum) fq = fq.eq('day', day)
        return fq
      })
      // fullCols — динамічний рядок (RES_COLS/RES_COLS_FAV), тип рядка не
      // виводиться; приводимо через unknown.
      const fullRows = rFull.error
        ? []
        : ((rFull.data as unknown as ResultRow[]) || [])
      merged.push(...fullRows)
    }

    // 5) Розкладаємо на results/allResults так само, як робив повний fetch.
    const allResults = effSum ? merged : []
    const results = effSum ? merged.filter((r) => r.day === day) : merged

    checkStale(allResults, results, teams)
    setState((s) => ({
      ...s,
      results,
      allResults,
      teams,
      offline: offlineRef.current,
    }))
  }, [checkStale, fetchTeams, fetchStandings, queryResults])

  // Перемикання групи: дотягуємо результати лише цієї групи, потім рендеримо.
  const switchGroup = useCallback(
    async (grp: string) => {
      const { eventId, sumMode, day } = argsRef.current
      // Спінер на час дотягування нової групи — інакше між кліком і відповіддю
      // показувалися б старі/порожні дані (й помилковий empty-стан).
      setState((s) => (s.loading ? s : { ...s, loading: true }))
      if (sumMode) {
        // Залік за всі дні: «Обрані» — за обраними bib (усі групи), звичайна
        // група — за grp. Поточний день виокремлюємо для тих видів, що його ще
        // використовують.
        const allResults =
          grp === FAV_GRP
            ? await fetchFavorites(true)
            : await (async () => {
                const r = await queryResults((opt) =>
                  sb
                    .from('results')
                    .select(withOpt(RES_COLS, opt))
                    .eq('event', eventId)
                    .eq('grp', grp),
                )
                return r.error ? [] : ((r.data as unknown as ResultRow[]) || [])
              })()
        setState((s) => ({
          ...s,
          allResults,
          results: allResults.filter((x) => x.day === day),
          teams: [],
          loading: false,
        }))
      } else {
        // Звичайна група або «Обрані» за день (fetchGroup розрізняє FAV_GRP);
        // паралельно — команди, якщо група естафетна.
        const [results, teams] = await Promise.all([fetchGroup(grp), fetchTeams(grp)])
        setState((s) => ({ ...s, results, allResults: [], teams, loading: false }))
      }
    },
    [fetchGroup, fetchFavorites, fetchTeams, queryResults],
  )

  // Ручне перепідключення (клік по «офлайн»): вмикаємо live назад, скидаємо
  // лічильники застою й ПОВНІСТЮ перезавантажуємо все (метадані + результати)
  // зі спінером — як F5, але без перезавантаження сторінки.
  const reconnect = useCallback(() => {
    goBackOnline() // setOffline(false) + reset stale + startLive()
    void load(true)
  }, [goBackOnline, load])

  // Перше завантаження + старт live. Перезавантаження при зміні дня/режиму.
  useEffect(() => {
    void load(true)
    startLive()
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current)
        pollTimerRef.current = null
      }
      if (channelRef.current) {
        sb.removeChannel(channelRef.current)
        channelRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Зміна дня або режиму «Сума» / «Командний залік» → дотягуємо відповідні дані (зі спінером).
  useEffect(() => {
    void load(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, sumMode, teamMode])

  // На вкладці «Обрані»: зміна складу обраних (додали/зняли зірочку) → тихо
  // переотримуємо список (без спінера — швидке точкове оновлення). Решти вкладок
  // це не стосується. favBibs.join — стабільний ключ за вмістом, не референцією.
  const favKey = favBibs.join(',')
  useEffect(() => {
    if (activeGrp !== FAV_GRP) return
    void (async () => {
      if (sumMode) {
        // «Сума»: тягнемо всі дні обраних для перерахунку заліку.
        const allResults = await fetchFavorites(true)
        setState((s) => ({
          ...s,
          allResults,
          results: allResults.filter((r) => r.day === day),
        }))
      } else {
        const results = await fetchFavorites(false)
        setState((s) => ({ ...s, results, allResults: [] }))
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favKey, activeGrp, sumMode, day])

  return { state, reload: load, switchGroup, reconnect }
}
