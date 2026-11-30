-- Run in the Supabase SQL Editor to sync Budgets, Templates, Inventory, Attendance, Invoices, and Audit Logs across devices.
create table if not exists public.company_workspace_data (
  company_id uuid not null references public.companies(id) on delete cascade,
  namespace text not null,
  data jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, namespace)
);

create index if not exists company_workspace_data_updated_idx
  on public.company_workspace_data (company_id, updated_at desc);

grant select, insert, update, delete on public.company_workspace_data to authenticated;

alter table public.company_workspace_data enable row level security;

drop policy if exists "Company members can read workspace data" on public.company_workspace_data;
create policy "Company members can read workspace data"
  on public.company_workspace_data for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = company_workspace_data.company_id
    )
  );

drop policy if exists "Company members can write workspace data" on public.company_workspace_data;
create policy "Company members can write workspace data"
  on public.company_workspace_data for insert to authenticated
  with check (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = company_workspace_data.company_id
    )
  );

drop policy if exists "Company members can update workspace data" on public.company_workspace_data;
create policy "Company members can update workspace data"
  on public.company_workspace_data for update to authenticated
  using (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = company_workspace_data.company_id
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = company_workspace_data.company_id
    )
  );

notify pgrst, 'reload schema';
