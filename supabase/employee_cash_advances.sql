-- Run after expense_integrity_controls.sql.
-- Records employee-reported cash advances separately from income and expenses.

create table if not exists public.employee_cash_advances (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null,
  employee_email text not null,
  employee_name text not null,
  received_date date not null,
  amount numeric not null check (amount > 0),
  payment_method text not null
    check (payment_method in ('UPI', 'Cash', 'Bank Transfer', 'Cheque')),
  project_id text,
  note text not null default '',
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists employee_cash_advances_company_created_idx
  on public.employee_cash_advances (company_id, created_at desc);
create index if not exists employee_cash_advances_employee_idx
  on public.employee_cash_advances (company_id, employee_id, received_date desc);

alter table public.employee_cash_advances enable row level security;
grant select on public.employee_cash_advances to authenticated;

drop policy if exists "Employees and managers can read assigned cash advances"
  on public.employee_cash_advances;
create policy "Employees and managers can read assigned cash advances"
  on public.employee_cash_advances for select to authenticated
  using (
    exists (
      select 1
      from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = employee_cash_advances.company_id
        and (
          (u.role = 'employee' and employee_cash_advances.employee_id = auth.uid())
          or (
            u.role in ('owner', 'partner')
            and (
              coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
              or (
                employee_cash_advances.project_id is not null
                and employee_cash_advances.project_id = any(u.project_ids)
              )
            )
          )
        )
    )
  );

create or replace function public.record_employee_cash_advance(
  p_company_id uuid,
  p_received_date date,
  p_amount numeric,
  p_payment_method text,
  p_project_id text,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  member_role text;
  member_project_ids text[];
  member_email text;
  member_name text;
  advance_id uuid;
begin
  if auth.uid() is null or p_company_id is null then
    raise exception 'Sign in and select a company before recording an advance'
      using errcode = '42501';
  end if;

  select u.role, u.project_ids
  into member_role, member_project_ids
  from public.users u
  where u.company_id = p_company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;

  if member_role is distinct from 'employee' then
    raise exception 'Only employees can record an advance receipt'
      using errcode = '42501';
  end if;
  if p_received_date is null or p_amount is null or p_amount <= 0
    or p_amount::text in ('NaN', 'Infinity', '-Infinity')
  then
    raise exception 'Enter a valid date and positive advance amount'
      using errcode = '22023';
  end if;
  if p_payment_method is null
    or p_payment_method not in ('UPI', 'Cash', 'Bank Transfer', 'Cheque')
  then
    raise exception 'Choose a supported payment method'
      using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_note, ''))) > 300 then
    raise exception 'Advance notes must be 300 characters or fewer'
      using errcode = '22023';
  end if;
  if p_project_id is not null
    and not exists (
      select 1 from public.projects p
      where p.company_id = p_company_id
        and p.id::text = p_project_id
    )
  then
    raise exception 'Choose a project from this company'
      using errcode = '22023';
  end if;
  if coalesce(member_project_ids, '{}'::text[]) <> '{}'::text[]
    and (
      p_project_id is null
      or not (p_project_id = any(member_project_ids))
    )
  then
    raise exception 'Choose a project assigned to your account'
      using errcode = '42501';
  end if;

  member_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  member_name := coalesce(
    nullif(auth.jwt() -> 'user_metadata' ->> 'full_name', ''),
    nullif(auth.jwt() -> 'user_metadata' ->> 'name', ''),
    nullif(member_email, ''),
    'Employee'
  );

  insert into public.employee_cash_advances (
    company_id, employee_id, employee_email, employee_name,
    received_date, amount, payment_method, project_id, note
  ) values (
    p_company_id, auth.uid(), member_email, member_name,
    p_received_date, p_amount, p_payment_method, p_project_id, btrim(coalesce(p_note, ''))
  )
  returning id into advance_id;

  return advance_id;
end;
$$;

revoke all on function public.record_employee_cash_advance(
  uuid, date, numeric, text, text, text
) from public;
grant execute on function public.record_employee_cash_advance(
  uuid, date, numeric, text, text, text
) to authenticated;

create or replace function public.acknowledge_employee_cash_advance(p_advance_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  advance_row public.employee_cash_advances%rowtype;
  member_role text;
  member_project_ids text[];
begin
  select * into advance_row
  from public.employee_cash_advances
  where id = p_advance_id
  for update;
  if not found then
    raise exception 'Cash advance not found'
      using errcode = 'P0002';
  end if;

  select u.role, u.project_ids
  into member_role, member_project_ids
  from public.users u
  where u.company_id = advance_row.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;

  if member_role is null or member_role not in ('owner', 'partner') then
    raise exception 'Only owners and partners can acknowledge employee advances'
      using errcode = '42501';
  end if;
  if coalesce(member_project_ids, '{}'::text[]) <> '{}'::text[]
    and (
      advance_row.project_id is null
      or not (advance_row.project_id = any(member_project_ids))
    )
  then
    raise exception 'You are not assigned to this advance project'
      using errcode = '42501';
  end if;

  update public.employee_cash_advances
  set acknowledged_at = coalesce(acknowledged_at, now()),
      acknowledged_by = coalesce(acknowledged_by, auth.uid())
  where id = p_advance_id;

  return true;
end;
$$;

revoke all on function public.acknowledge_employee_cash_advance(uuid) from public;
grant execute on function public.acknowledge_employee_cash_advance(uuid) to authenticated;

alter table public.expenses
  add column if not exists advance_id uuid
    references public.employee_cash_advances(id) on delete restrict;

create index if not exists expenses_advance_id_idx
  on public.expenses (advance_id)
  where advance_id is not null;

create or replace function public.validate_employee_cash_advance_expense()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  advance_row public.employee_cash_advances%rowtype;
  already_spent numeric;
  employee_spent numeric;
  total_employee_advances numeric;
begin
  if new.advance_id is null then
    return new;
  end if;

  select * into advance_row
  from public.employee_cash_advances
  where id = new.advance_id;
  if not found then
    raise exception 'The selected cash advance does not exist'
      using errcode = '23503';
  end if;
  if advance_row.company_id <> new.company_id
    or advance_row.employee_id is distinct from new.created_by
  then
    raise exception 'This expense cannot use another employee’s cash advance'
      using errcode = '42501';
  end if;
  if advance_row.project_id is not null
    and new.project_id is distinct from advance_row.project_id
  then
    raise exception 'Choose the project assigned to this cash advance'
      using errcode = '22023';
  end if;

  perform 1
  from public.employee_cash_advances a
  where a.company_id = advance_row.company_id
    and a.employee_id = advance_row.employee_id
  order by a.id
  for update;

  if new.status = 'rejected' or new.voided_at is not null then
    return new;
  end if;

  select coalesce(sum(e.amount), 0)
  into already_spent
  from public.expenses e
  where e.advance_id = new.advance_id
    and e.id is distinct from new.id
    and coalesce(e.status, 'approved') <> 'rejected'
    and e.voided_at is null;

  if already_spent + new.amount > advance_row.amount then
    raise exception 'This expense exceeds the remaining cash advance balance'
      using errcode = '23514';
  end if;

  select coalesce(sum(e.amount), 0)
  into employee_spent
  from public.expenses e
  where e.company_id = advance_row.company_id
    and e.created_by = advance_row.employee_id
    and e.id is distinct from new.id
    and coalesce(e.status, 'approved') <> 'rejected'
    and e.voided_at is null;

  select coalesce(sum(a.amount), 0)
  into total_employee_advances
  from public.employee_cash_advances a
  where a.company_id = advance_row.company_id
    and a.employee_id = advance_row.employee_id;

  if employee_spent + new.amount > total_employee_advances then
    raise exception 'This expense exceeds the employee cash advance balance'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists expenses_validate_employee_cash_advance on public.expenses;
create trigger expenses_validate_employee_cash_advance
  before insert or update of company_id, created_by, amount, status, voided_at, advance_id
  on public.expenses
  for each row execute function public.validate_employee_cash_advance_expense();

do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'employee_cash_advances'
  ) then
    execute 'alter publication supabase_realtime add table public.employee_cash_advances';
  end if;
end;
$$;

notify pgrst, 'reload schema';
