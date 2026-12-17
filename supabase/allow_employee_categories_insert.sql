-- Run in Supabase SQL Editor to allow company members (including employees)
-- to read and create custom categories for their company while keeping
-- category deletion/modification restricted to owners and partners.

alter table public.categories enable row level security;
grant select, insert on public.categories to authenticated;

drop policy if exists "Company members can read categories" on public.categories;
create policy "Company members can read categories"
  on public.categories for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = categories.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role in ('owner', 'partner', 'employee')
    )
  );

drop policy if exists "Company members can add categories" on public.categories;
create policy "Company members can add categories"
  on public.categories for insert to authenticated
  with check (
    exists (
      select 1 from public.users u
      where u.company_id = categories.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role in ('owner', 'partner', 'employee')
    )
  );

drop policy if exists "Managers can update and delete categories" on public.categories;
create policy "Managers can update and delete categories"
  on public.categories for all to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = categories.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role in ('owner', 'partner')
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where u.company_id = categories.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role in ('owner', 'partner')
    )
  );
