-- =====================================================================
--  Міграція наявної онлайн-бази: загальнокомандний залік (OrientPyx, 2026-12).
--
--  Для бази, створеної раніше за таблицю team_standings (або з першою її
--  версією, без колонки «поза конкурсом» oc). Нічого не видаляє й не
--  перестворює: лише додає таблицю, колонку і доступ глядачів на читання.
--  Повторний запуск безпечний.
--
--  Supabase → SQL Editor → New query → встав увесь файл → Run.
--  Нова база цього не потребує: schema.sql уже містить усе нижче.
-- =====================================================================

create table if not exists public.team_standings (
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

-- Таблиця першої версії заліку — без колонки «поза конкурсом».
alter table public.team_standings add column if not exists oc boolean not null default false;

-- Глядачі читають через anon-ключ (тільки SELECT); publisher пише service_role-ключем.
alter table public.team_standings enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'team_standings' and policyname = 'read team_standings'
  ) then
    create policy "read team_standings" on public.team_standings for select to anon using (true);
  end if;
end $$;

-- Щоб API (PostgREST) побачив нову таблицю одразу, а не після оновлення кешу.
notify pgrst, 'reload schema';
