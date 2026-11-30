-- Run in Supabase SQL Editor to connect site activity and expenses to projects.
alter table public.expenses
  add column if not exists project_id text;

create index if not exists expenses_company_project_date_idx
  on public.expenses (company_id, project_id, date);

alter table public.site_journal
  add column if not exists project_id text;

-- Use an empty project id for company-wide logs so a journal can be unique
-- per date and project while remaining compatible with the existing schema.
update public.site_journal set project_id = '' where project_id is null;
alter table public.site_journal alter column project_id set default '';
alter table public.site_journal alter column project_id set not null;

do $$
declare
  unique_constraint record;
  unique_index record;
begin
  for unique_constraint in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.site_journal'::regclass
      and c.contype = 'u'
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from pg_attribute a
        where a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      ) = array['company_id', 'date']::text[]
  loop
    execute format('alter table public.site_journal drop constraint %I', unique_constraint.conname);
  end loop;

  for unique_index in
    select idx.relname
    from pg_index i
    join pg_class idx on idx.oid = i.indexrelid
    where i.indrelid = 'public.site_journal'::regclass
      and i.indisunique
      and i.indnkeyatts = 2
      and i.indpred is null
      and i.indexprs is null
      and not exists (
        select 1 from pg_constraint c where c.conindid = i.indexrelid
      )
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from unnest(i.indkey) with ordinality key_column(attnum, ordinal)
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = key_column.attnum
        where key_column.ordinal <= i.indnkeyatts
      ) = array['company_id', 'date']::text[]
  loop
    execute format('drop index public.%I', unique_index.relname);
  end loop;
end $$;

create unique index if not exists site_journal_company_date_project_uidx
  on public.site_journal (company_id, date, project_id);

alter table public.projects
  add column if not exists stage_budgets jsonb not null default '{}'::jsonb,
  add column if not exists retention_pct numeric not null default 0,
  add column if not exists retention_released numeric not null default 0;
