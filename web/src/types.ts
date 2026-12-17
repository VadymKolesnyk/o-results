// Типи відповідають таблицям Supabase (online/schema.sql) і колонкам,
// що реально тягне сторінка (RES_COLS / GRP_COLS з online/results.html).

export type Status =
  | 'finished'
  | 'finished_pending'
  | 'running'
  | 'dnf'
  | 'dsq'
  | 'dns';

// Порядок статусів у групі: фініш (за місцем) → ще обробляються → біжать →
// зняті → не старт. (1:1 зі STATUS_ORDER у results.html.)
export const STATUS_ORDER: Record<string, number> = {
  finished: 0,
  finished_pending: 1,
  running: 2,
  dnf: 3,
  dsq: 4,
  dns: 5,
};

// Тягнемо лише ті колонки, що реально показує/використовує сторінка (не *),
// щоб зменшити трафік. Пропущений: finish_time. extra (додаткові колонки)
// дописуємо до запиту лише коли конфіг їх показує (див. useLiveResults).
// grp не тягнемо: кожен запит до results фіксує .eq('grp', …), тож значення
// в усіх рядках однакове й відоме заздалегідь. day лишаємо — у режимі «Сума»
// тягнемо групу за ВСІ дні й розрізняємо рядки саме за day.
export const RES_COLS =
  'bib,day,rk,full_name,team,club,region,status,reason,start_time,result_time,result_seconds,points,birth,qual,updated_at';

// Для виду «Обрані» тягнемо ще й grp — учасники зібрані з різних груп, тож треба
// показати, з якої кожен (звичайні запити grp не тягнуть навмисно — він сталий
// у межах запиту). grp додаємо в ResultRow як необов'язкове поле.
export const RES_COLS_FAV = RES_COLS + ',grp';

// Фоновий sync (polling/realtime) тягне ЛИШЕ ці колонки: ключ (bib,day) +
// поля, що реально змінюються під час перегонів. Решта (full_name, team, club,
// start_time) під час змагання стабільна — її лишаємо з уже завантаженого рядка.
// Нові учасники (невідомий bib) не мають цих сталих полів — тоді робимо
// разовий повний дозапит (див. useLiveResults.syncResults).
export const SYNC_COLS =
  'bib,day,rk,status,reason,result_time,result_seconds,points,updated_at';
// Підмножина мутабельних полів, що накладаємо на наявний рядок при merge.
export type SyncRow = Pick<
  ResultRow,
  | 'bib'
  | 'day'
  | 'rk'
  | 'status'
  | 'reason'
  | 'result_time'
  | 'result_seconds'
  | 'points'
  | 'updated_at'
  | 'extra'
  | 'score'
>;

// ord — порядок вкладок груп (groupNames): як у програмі, що публікує.
export const GRP_COLS = 'name,controls,distance_km,ord';

export interface EventRow {
  id: string;
  title: string | null;
  subtitle: string | null;
  standings: boolean | null; // вкладка «Сума» (залік)
  points: boolean | null; // показувати колонку «Очки»
  display_config: DisplayConfig | null; // конфіг колонок (null = типові)
}

// Конфіг однієї колонки таблиці результатів.
export interface ColumnConfig {
  key: string;
  order: number;
  lg: boolean; // показувати на великому екрані
  sm: boolean; // показувати на малому екрані
  // Лише в додаткової колонки OrientPyx (колонка плагіна «weighted.k» чи
  // додаткове поле учасника «field.gender»): її підпис. Значення — у
  // results.extra / legs[].extra за key.
  label?: string;
}

// Повний конфіг відображення (дзеркало DisplayConfig у .NET / events.display_config).
export interface DisplayConfig {
  version: number;
  points: boolean;
  standings: boolean;
  // Розділення «Результат» / «Статус(DSQ)» окремо для великого й малого екрана.
  separateDsqLg: boolean;
  separateDsqSm: boolean;
  columns: ColumnConfig[];
  // Тай-брейк заліку «Сума» — «Пріоритетний день» OrientPyx, як у протоколі по сумі днів:
  // priorityDay — номер дня (за рівної суми вище той, у кого більше результатів, далі —
  // більше очок цього дня); noPriorityDay — рівна сума ділить місце. Немає обох (старіший
  // OrientPyx або не вибрано) — власне правило сайту: дні від останнього до першого.
  priorityDay?: number | null;
  noPriorityDay?: boolean;
  // Загальнокомандні заліки OrientPyx (рядки — таблиця team_standings): id, назва
  // і номери зарахованих днів (колонки days). Немає — вкладки «Командний залік» немає.
  teamStandings?: TeamStandingInfo[];
}

export interface TeamStandingInfo {
  id: string;
  name: string;
  days: number[];
}

// Типовий конфіг (коли display_config === null). Мусить 1:1 збігатися з
// OnlineDisplayConfig.Default у .NET. За замовчуванням: розділення
// «Результат»/«Статус» на великому екрані; gap одразу після result_time;
// № / старт / клуб / відставання / статус — лише на великому; «Наростаючий»
// (естафета) і «Бали» (рогейн, за вибором) — на обох; «Очки» — лише на
// великому; команда/birth/qual — вимкнені.
export const DEFAULT_DISPLAY_CONFIG: DisplayConfig = {
  version: 1,
  points: false,
  standings: false,
  separateDsqLg: true,
  separateDsqSm: false,
  columns: [
    { key: 'rk', order: 0, lg: true, sm: true },
    { key: 'full_name', order: 1, lg: true, sm: true },
    { key: 'bib', order: 2, lg: true, sm: false },
    { key: 'birth', order: 3, lg: false, sm: false },
    { key: 'qual', order: 4, lg: false, sm: false },
    { key: 'team', order: 5, lg: false, sm: false },
    { key: 'club', order: 6, lg: true, sm: false },
    { key: 'region', order: 7, lg: true, sm: true },
    { key: 'start_time', order: 8, lg: true, sm: false },
    { key: 'result_time', order: 9, lg: true, sm: true },
    { key: 'gap', order: 10, lg: true, sm: false },
    { key: 'cumulative', order: 11, lg: true, sm: true },
    { key: 'status', order: 12, lg: true, sm: false },
    { key: 'score', order: 13, lg: true, sm: true },
    { key: 'points', order: 14, lg: true, sm: false },
  ],
};

export interface EventDay {
  day: number;
  label: string | null;
  ord: number | null;
}

export interface GroupRow {
  name: string;
  controls: number | null;
  distance_km: number | null;
  ord: number | null;
}

export interface ResultRow {
  bib: number; // < 0 — учасник без стартового номера (ключ OrientPyx); показувати через fmtBib
  day: number;
  rk: number | null;
  full_name: string | null;
  team: string | null; // команда (рогейн); порожньо в особистих
  club: string | null;
  region: string | null;
  status: Status;
  reason: string | null;
  start_time: string | null;
  result_time: string | null;
  result_seconds: number | null;
  points: number | null; // очки за правилом очок (OrientPyx); порожньо без правила
  // Бали формату з балами (рогейн, за вибором за часом): сума вартостей КП зі
  // штрафом і бонусом. Тягнемо лише коли конфіг показує колонку score (у
  // проєкті, створеному до неї, колонки може не бути) — інакше undefined.
  score?: number | null;
  birth: string | null; // рік народження (GR)
  qual: string | null; // розряд (KVAL)
  updated_at: string;
  // Значення додаткових колонок (плагінів, додаткових полів) за key; тягнемо
  // лише коли конфіг показує хоч одну (інакше undefined).
  extra?: Record<string, string> | null;
  // Назва групи. Тягнемо лише для виду «Обрані» (RES_COLS_FAV); інакше undefined.
  grp?: string | null;
}

// --- Естафета (таблиця relay_teams) ---------------------------------------
// Групи-естафети OrientPyx пише НЕ в results (номер етапу «100.2» не цілий bib),
// а окремим рядком на команду з етапами в jsonb. Контракт — OrientPyx
// docs/online-snapshot.md. Таблиці може не бути (старий проєкт) — тоді фронт
// просто не бачить команд і показує групу як звичайну.

// Статус етапу: як у results + «pending» (попередній етап ще без фінішу).
export type LegStatus = Status | 'pending'

export interface RelayLeg {
  leg: number
  bib: string // «100.2»
  full_name: string | null // null — етап без бігуна
  birth: string | null
  // Розряд, клуб, регіон бігуна і старт етапу. Старіший OrientPyx їх не шле.
  qual?: string | null
  club?: string | null
  region?: string | null
  start_time?: string | null
  course: string | null // призначена дистанція етапу (null — одна на групу)
  leg_time: string | null // «Час» — чистий час етапу (фініш − старт етапу)
  // «Результат» — зарахований час етапу (зважена естафета: T·K); старіший
  // OrientPyx його не шле — тоді він дорівнює leg_time.
  result_time?: string | null
  cumulative: string | null // наростаючий (зарахований) час команди
  status: LegStatus
  reason: string | null
  restarted: boolean
  extra: Record<string, string> | null // значення додаткових колонок за key
}

export interface RelayColumn {
  key: string
  label: string
}

export interface RelayTeamRow {
  num: number
  rk: number | null
  name: string | null
  club: string | null
  region: string | null
  result_time: string | null
  result_seconds: number | null
  points: number | null
  status: Status
  reason: string | null
  out_of_competition: boolean | null
  restarted: boolean | null
  columns: RelayColumn[] | null
  legs: RelayLeg[] | null
  updated_at: string
}

// --- Загальнокомандний залік (таблиця team_standings) ----------------------
// Рядок = команда заліку за всі зараховані дні (OrientPyx рахує сам). Таблиці
// може не бути (старий проєкт) — тоді фронт вважає залік порожнім.
export interface TeamStandingRow {
  standing_id: string
  team_key: string
  team: string | null
  rk: number | null // місце; null — без зарахованих очок або поза конкурсом
  oc: boolean | null // поза конкурсом (команда більша за дозволену): «п/к» замість місця
  total: number | null
  days: number[] | null // суми за днями заліку (TeamStandingInfo.days)
  ord: number
  updated_at: string
}

// Рядків мало (десятки команд) — тягнемо всі заліки змагання одним запитом.
export const TEAM_STANDING_COLS = 'standing_id,team_key,team,rk,oc,total,days,ord,updated_at'

// Команди однієї групи дня — тягнемо все потрібне одним запитом (рядків мало).
export const RELAY_COLS =
  'num,rk,name,club,region,result_time,result_seconds,points,status,reason,out_of_competition,restarted,columns,legs,updated_at'
