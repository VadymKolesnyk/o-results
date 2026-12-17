-- =====================================================================
--  Схема онлайн-результатів для Supabase (PostgreSQL).
--  Підтримує БАГАТО змагань, у кожного — довільна кількість днів.
--  Структура «Орієнтир» (OLD.DBF + GRUPA.DBF), кодування Windows-1251.
--
--  Виконати один раз: Supabase → SQL Editor → New query → вставити → Run.
--  ⚠️ Скрипт ПЕРЕСТВОРЮЄ таблиці (drop+create). Якщо в тебе вже є дані,
--     які треба зберегти — закоментуй блок DROP нижче.
-- =====================================================================

drop table if exists public.team_standings cascade;
drop table if exists public.relay_teams cascade;
drop table if exists public.results    cascade;
drop table if exists public.groups     cascade;
drop table if exists public.event_days cascade;
drop table if exists public.events     cascade;

-- ---------------------------------------------------------------------
--  Змагання (верхня сутність).
-- ---------------------------------------------------------------------
create table public.events (
  id          text primary key,        -- slug: "kyiv2025" (з URL ?event=...)
  title       text not null,           -- "Kyiv City Race"
  subtitle    text,                    -- "31.05–01.06.2025"
  days_count  int  not null default 1,
  standings   boolean not null default false, -- вмикає вкладку «Сума» (залік) на сторінці
  points      boolean not null default false, -- показувати колонку «Очки»
  display_config jsonb,                        -- конфіг колонок (які/порядок/великий-малий екран)
  updated_at  timestamptz not null default now()
);

-- Дні змагання (для вкладок і підписів на сторінці).
create table public.event_days (
  event   text not null references public.events(id) on delete cascade,
  day     int  not null,
  label   text,                        -- "30 травня"
  ord     int  not null default 0,
  primary key (event, day)
);

-- ---------------------------------------------------------------------
--  Параметри груп (GRUPA.DBF): довжина, к-сть КП.
-- ---------------------------------------------------------------------
create table public.groups (
  event       text not null,
  name        text not null,           -- "Ч18", "Ж21Е", "OPEN"
  day         int  not null default 1,
  distance_km numeric,                 -- DLINA
  controls    int,                     -- KP (к-сть КП)
  ord         int  not null default 0, -- порядок виводу (як у GRUPA.DBF)
  primary key (event, name, day)
);

-- ---------------------------------------------------------------------
--  Результати учасників (OLD.DBF). Рядок = учасник у дні змагання.
-- ---------------------------------------------------------------------
create table public.results (
  event          text not null,
  bib            int  not null,        -- NOMER; < 0 — учасник без номера (сталий ключ OrientPyx, не показується)
  day            int  not null default 1,

  grp            text not null,        -- GRUP ("Ч18")
  rk             int,                  -- M_1: місце (порожнє = ще нема)
  full_name      text not null,        -- FAM
  team           text,                 -- KOM1 (область/регіон) — як "Team" на бланку
  club           text,                 -- KOM2 (клуб)
  region         text,                 -- дубль KOM1 для зручності фільтра
  birth          text,                 -- GR ("15.06.2007")
  qual           text,                 -- KVAL виконаний розряд / W_1
  reason         text,                 -- причина зняття для показу: "MP", "DNS"…

  start_time     text,                 -- S_1 "13:42:31"
  finish_time    text,                 -- F_1 "14:01:03.3"
  result_time    text,                 -- R_1 "00:18:32"
  result_seconds int,                  -- R_1 у секундах (для сортування)
  points         numeric,              -- очки за правилом очок (напр. 100*(2 - час/час_переможця)); NULL = немає
  score          int,                  -- бали формату з балами (рогейн, за вибором): сума вартостей КП зі штрафом і бонусом

  -- Обчислений статус (рахується в publisher, спирається на U_DAL, а НЕ на M_1=0):
  --  finished         — фініш + місце (M_1 > 0)
  --  finished_pending — фініш є, час є, місце ще рахується (M_1 = 0, без зняття)
  --  running          — стартував, ще не фінішував
  --  dsq              — знятий (U_DAL = MP / DNS / …)
  --  dns              — не стартував
  status         text not null default 'dns'
                 check (status in ('finished','finished_pending','running','dsq','dnf','dns')),

  -- Значення додаткових колонок OrientPyx (колонки плагінів, додаткові поля
  -- учасника) за ключем: {"weighted.k": "0.95", "field.gender": "Ч"}. Які
  -- показувати й з яким підписом — events.display_config.columns[].label.
  extra          jsonb,

  updated_at     timestamptz not null default now(),

  primary key (event, bib, day)
);

create index results_grp_idx on public.results (event, day, grp, rk);

-- ---------------------------------------------------------------------
--  Естафети (OrientPyx). Рядок = команда групи-естафети в дні змагання;
--  етапи — jsonb-масив legs. Групи-естафети НЕ пишуться в results (номер
--  етапу «100.2» не цілий bib). Контракт полів — OrientPyx
--  docs/online-snapshot.md. Таблиця опційна: без неї publisher і сторінка
--  просто працюють без естафет.
-- ---------------------------------------------------------------------
create table public.relay_teams (
  event              text not null,
  day                int  not null,
  num                int  not null,    -- номер команди (унікальний у дні)
  grp                text,             -- група
  name               text,
  club               text,
  region             text,
  rk                 int,              -- місце команди (null — без місця)
  result_time        text,             -- час команди "00:58:05"
  result_seconds     int,
  points             numeric,          -- очки команди (однакові всім членам)
  status             text,             -- як у results
  reason             text,             -- MP / OVT / DNF / DSQ при status = dsq
  out_of_competition boolean,          -- «П/К»
  restarted          boolean,          -- команда з перезапуском
  columns            jsonb,            -- [{key,label}] колонки плагіна в legs[].extra (для старішого сайту)
  legs               jsonb,            -- [{leg,bib,full_name,birth,qual,club,region,course,start_time,
                                       --   leg_time,result_time,cumulative,status,reason,restarted,extra}]
  updated_at         text,
  primary key (event, day, num)
);

create index relay_teams_grp_idx on public.relay_teams (event, day, grp);

-- ---------------------------------------------------------------------
--  Загальнокомандний залік (OrientPyx). Рядок = команда заліку (область,
--  клуб чи ДЮСШ, з номером команди) за всі зараховані дні. Які заліки є
--  і які в них дні — events.display_config.teamStandings. Контракт полів —
--  OrientPyx docs/online-snapshot.md. Таблиця опційна: без неї publisher
--  і сторінка просто працюють без заліку.
-- ---------------------------------------------------------------------
create table public.team_standings (
  event        text not null,
  standing_id  text not null,           -- id заліку в OrientPyx
  team_key     text not null,           -- сталий ключ команди (id області/клубу/ДЮСШ + номер)
  standing     text,                    -- назва заліку: «КЧУ дорослі»
  team         text,                    -- команда: «м.Київ 2»
  rk           int,                     -- місце (null — без зарахованих очок або поза конкурсом)
  oc           boolean not null default false, -- поза конкурсом (команда більша за дозволену): без місця
  total        numeric,                 -- сума очок
  days         jsonb,                   -- суми за зарахованими днями: [120.5, 98, 0]
                                        --   (номери днів — display_config.teamStandings[].days)
  ord          int  not null default 0, -- порядок у заліку
  updated_at   text,
  primary key (event, standing_id, team_key)
);

-- ---------------------------------------------------------------------
--  RLS: глядачі читають через anon-ключ (тільки SELECT).
--  Запис іде з publisher через service_role-ключ (обходить RLS).
-- ---------------------------------------------------------------------
alter table public.events     enable row level security;
alter table public.event_days enable row level security;
alter table public.groups     enable row level security;
alter table public.results    enable row level security;
alter table public.relay_teams enable row level security;
alter table public.team_standings enable row level security;

create policy "read events"     on public.events     for select to anon using (true);
create policy "read event_days" on public.event_days for select to anon using (true);
create policy "read groups"     on public.groups     for select to anon using (true);
create policy "read results"    on public.results    for select to anon using (true);
create policy "read relay_teams" on public.relay_teams for select to anon using (true);
create policy "read team_standings" on public.team_standings for select to anon using (true);

-- ---------------------------------------------------------------------
--  Якщо БД уже існує і таблиці перестворювати НЕ хочеш — додай лише нові
--  колонки (бали + прапорець заліку) без drop:
--    alter table public.results add column if not exists points numeric;
--    alter table public.events  add column if not exists standings boolean not null default false;
--    alter table public.events  add column if not exists points boolean not null default false;
--    alter table public.events  add column if not exists display_config jsonb;
--    alter table public.results add column if not exists extra jsonb;
--    alter table public.results add column if not exists score integer;
--
--  Естафети (OrientPyx) на вже наявній БД — виконай окремо блок
--  «create table public.relay_teams …» + індекс вище, а потім:
--    alter table public.relay_teams enable row level security;
--    create policy "read relay_teams" on public.relay_teams for select to anon using (true);
--
--  Загальнокомандний залік (OrientPyx) на вже наявній БД — виконай цілим
--  файлом migrations/2026-12-17-team-standings.sql (нічого не видаляє,
--  повторний запуск безпечний; додає і колонку oc до першої версії таблиці).
-- ---------------------------------------------------------------------

-- (Опційно) Realtime — миттєве оновлення сторінки:
-- alter publication supabase_realtime add table public.results;
-- alter publication supabase_realtime add table public.groups;
-- alter publication supabase_realtime add table public.event_days;
