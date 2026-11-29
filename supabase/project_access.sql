-- Run in the Supabase SQL Editor to enable project creation and project-scoped access.
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  site text,
  budget numeric,
  color text,
  emoji text,
  partner_shares jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.projects
  add column if not exists site text,
  add column if not exists budget numeric,
  add column if not exists color text,
  add column if not exists emoji text,
  add column if not exists partner_shares jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

alter table public.users
  add column if not exists project_ids text[] not null default '{}';

update public.users set project_ids = '{}' where project_ids is null;
alter table public.users alter column project_ids set default '{}';
alter table public.users alter column project_ids set not null;

alter table public.expenses add column if not exists project_id text;
alter table public.income add column if not exists project_id text;
alter table public.site_journal
  add column if not exists project_id text;

update public.site_journal set project_id = '' where project_id is null;
alter table public.site_journal alter column project_id set default '';
alter table public.site_journal alter column project_id set not null;

create index if not exists projects_company_created_idx
  on public.projects (company_id, created_at desc);
create index if not exists expenses_company_project_idx
  on public.expenses (company_id, project_id);
create index if not exists income_company_project_idx
  on public.income (company_id, project_id);

grant select, insert, update, delete on public.projects to authenticated;

alter table public.projects enable row level security;

drop policy if exists "Company members can view assigned projects" on public.projects;
create policy "Company members can view assigned projects"
  on public.projects for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = projects.company_id
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or projects.id::text = any(u.project_ids)
        )
    )
  );

drop policy if exists "Unscoped owners and partners can create projects" on public.projects;
create policy "Unscoped owners and partners can create projects"
  on public.projects for insert to authenticated
  with check (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = projects.company_id
        and u.role in ('owner', 'partner')
        and coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
    )
  );

drop policy if exists "Assigned owners and partners can update projects" on public.projects;
create policy "Assigned owners and partners can update projects"
  on public.projects for update to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = projects.company_id
        and u.role in ('owner', 'partner')
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or projects.id::text = any(u.project_ids)
        )
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = projects.company_id
        and u.role in ('owner', 'partner')
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or projects.id::text = any(u.project_ids)
        )
    )
  );

drop policy if exists "Assigned owners and partners can delete projects" on public.projects;
create policy "Assigned owners and partners can delete projects"
  on public.projects for delete to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = projects.company_id
        and u.role in ('owner', 'partner')
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or projects.id::text = any(u.project_ids)
        )
    )
  );

-- These restrictive policies narrow the application's existing company policies.
-- A user with no project_ids retains the existing company-wide behavior.
drop policy if exists "Project assignment restricts expense access" on public.expenses;
create policy "Project assignment restricts expense access"
  on public.expenses as restrictive for all to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = expenses.company_id
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or expenses.project_id::text = any(u.project_ids)
        )
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = expenses.company_id
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or expenses.project_id::text = any(u.project_ids)
        )
    )
  );

drop policy if exists "Project assignment restricts income access" on public.income;
create policy "Project assignment restricts income access"
  on public.income as restrictive for all to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = income.company_id
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or income.project_id::text = any(u.project_ids)
        )
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = income.company_id
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or income.project_id::text = any(u.project_ids)
        )
    )
  );

drop policy if exists "Project assignment restricts journal access" on public.site_journal;
create policy "Project assignment restricts journal access"
  on public.site_journal as restrictive for all to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = site_journal.company_id
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or site_journal.project_id::text = any(u.project_ids)
        )
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = site_journal.company_id
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or site_journal.project_id::text = any(u.project_ids)
        )
    )
  );

notify pgrst, 'reload schema';
