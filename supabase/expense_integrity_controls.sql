-- Run after project_access.sql, employee_expense_approval.sql, and
-- employee_pending_expense_management.sql.
-- Adds expense history, voiding, correction approval, conflict detection, and period locks.

alter table public.expenses
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid,
  add column if not exists void_reason text;

create table if not exists public.expense_audit_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  expense_id uuid,
  actor_user_id uuid,
  actor_email text,
  action text not null,
  reason text,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create index if not exists expense_audit_log_company_created_idx
  on public.expense_audit_log (company_id, created_at desc);

alter table public.expense_audit_log enable row level security;
grant select on public.expense_audit_log to authenticated;

drop policy if exists "Owners can read expense audit history" on public.expense_audit_log;
create policy "Owners can read expense audit history"
  on public.expense_audit_log for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = expense_audit_log.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'owner'
    )
  );

create table if not exists public.expense_periods (
  company_id uuid not null references public.companies(id) on delete cascade,
  period_start date not null,
  closed_at timestamptz,
  closed_by uuid,
  reopened_at timestamptz,
  reopened_by uuid,
  reopen_reason text,
  primary key (company_id, period_start),
  check (extract(day from period_start) = 1)
);

alter table public.expense_periods enable row level security;
grant select on public.expense_periods to authenticated;

drop policy if exists "Owners can read expense periods" on public.expense_periods;
create policy "Owners can read expense periods"
  on public.expense_periods for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = expense_periods.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'owner'
    )
  );

create table if not exists public.expense_change_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  expense_id uuid not null,
  project_id text,
  requested_by uuid not null,
  requested_by_email text,
  requested_at timestamptz not null default now(),
  reason text not null,
  expected_version integer not null,
  before_data jsonb not null,
  proposed_data jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_reason text
);

create unique index if not exists expense_change_requests_one_pending_per_expense_idx
  on public.expense_change_requests (expense_id)
  where status = 'pending';

create index if not exists expense_change_requests_company_status_idx
  on public.expense_change_requests (company_id, status, requested_at desc);

alter table public.expense_change_requests enable row level security;
grant select on public.expense_change_requests to authenticated;

drop policy if exists "Managers can read expense correction requests" on public.expense_change_requests;
create policy "Managers can read expense correction requests"
  on public.expense_change_requests for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = expense_change_requests.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role in ('owner', 'partner')
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or expense_change_requests.project_id::text = any(u.project_ids)
        )
    )
  );

create or replace function public.expense_period_start(p_date text)
returns date
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  parsed_date date;
begin
  if p_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' then
    parsed_date := make_date(
      split_part(p_date, '/', 3)::integer,
      split_part(p_date, '/', 2)::integer,
      split_part(p_date, '/', 1)::integer
    );
  elsif p_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    parsed_date := p_date::date;
  else
    raise exception 'Invalid expense date: %', p_date using errcode = '22007';
  end if;

  return date_trunc('month', parsed_date)::date;
end;
$$;

create or replace function public.is_expense_period_closed(p_company_id uuid, p_date text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.expense_periods p
    where p.company_id = p_company_id
      and p.period_start = public.expense_period_start(p_date)
      and p.closed_at is not null
  );
$$;

create or replace function public.bump_expense_version()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create or replace function public.apply_employee_expense_auto_approval()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  member_role text;
  approval_limit numeric;
begin
  select u.role
  into member_role
  from public.users u
  where u.company_id = new.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;

  if tg_op = 'UPDATE'
    and old.status = 'approved'
    and new.amount is not distinct from old.amount
  then
    new.status := old.status;
    new.approval_required := old.approval_required;
    return new;
  end if;

  if member_role = 'employee' then
    select c.employee_auto_approval_limit
    into approval_limit
    from public.companies c
    where c.id = new.company_id;

    approval_limit := coalesce(approval_limit, 30000);
    if new.amount is not null and new.amount >= 0 and new.amount <= approval_limit then
      new.status := 'approved';
      new.approval_required := false;
    else
      new.status := 'pending';
      new.approval_required := true;
    end if;
  elsif member_role in ('owner', 'partner') and tg_op = 'INSERT' then
    new.status := 'pending';
    new.approval_required := true;
  end if;

  return new;
end;
$$;

drop trigger if exists expenses_bump_version on public.expenses;
create trigger expenses_bump_version
  before update on public.expenses
  for each row execute function public.bump_expense_version();

create or replace function public.guard_expense_mutations()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  member_role text;
  actor_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  approved_correction boolean :=
    coalesce(current_setting('workbills.approved_correction', true), '') = 'true';
  authorized_void boolean :=
    coalesce(current_setting('workbills.authorized_void', true), '') = 'true';
begin
  if tg_op = 'INSERT' then
    select u.role into member_role
    from public.users u
    where u.company_id = new.company_id
      and lower(u.email) = actor_email
    limit 1;

    if member_role is null or new.created_by is distinct from auth.uid() then
      raise exception 'Expenses must be created by a member of this company'
        using errcode = '42501';
    end if;
    if public.is_expense_period_closed(new.company_id, new.date::text) then
      raise exception 'This expense period is closed'
        using errcode = '55000';
    end if;
    return new;
  end if;

  select u.role into member_role
  from public.users u
  where u.company_id = old.company_id
    and lower(u.email) = actor_email
  limit 1;

  if new.company_id is distinct from old.company_id
    or new.created_by is distinct from old.created_by
  then
    raise exception 'Expense company and creator cannot be changed'
      using errcode = '42501';
  end if;

  if old.voided_at is not null and not authorized_void then
    raise exception 'Voided expenses are immutable'
      using errcode = '42501';
  end if;
  if authorized_void then
    if old.voided_at is not null
      or new.voided_at is null
      or new.voided_by is distinct from auth.uid()
      or (
        to_jsonb(new) - array[
          'updated_at', 'version', 'voided_at', 'voided_by', 'void_reason'
        ]
      ) is distinct from (
        to_jsonb(old) - array[
          'updated_at', 'version', 'voided_at', 'voided_by', 'void_reason'
        ]
      )
    then
      raise exception 'Only an active expense can be voided'
        using errcode = '42501';
    end if;
  elsif new.voided_at is distinct from old.voided_at
    or new.voided_by is distinct from old.voided_by
    or new.void_reason is distinct from old.void_reason
  then
    raise exception 'Expense void details can only be changed through the void action'
      using errcode = '42501';
  end if;

  if public.is_expense_period_closed(old.company_id, old.date::text)
    or public.is_expense_period_closed(new.company_id, new.date::text)
  then
    raise exception 'Reopen the closed expense period before changing entries in it'
      using errcode = '55000';
  end if;

  if member_role in ('owner', 'partner')
    and old.created_by = auth.uid()
    and old.status is distinct from new.status
    and new.status = 'approved'
  then
    raise exception 'You cannot approve an expense you submitted'
      using errcode = '42501';
  end if;

  if old.status = 'approved' and not approved_correction then
    if new.status is distinct from old.status
      or new.approval_required is distinct from old.approval_required
    then
      raise exception 'Approved expenses can only change through an approved correction request'
        using errcode = '42501';
    end if;

    if new.amount is distinct from old.amount then
      raise exception 'Approved expenses can only change amount through an approved correction request'
        using errcode = '42501';
    end if;

    if old.photo_url is not null
      and nullif(trim(coalesce(new.photo_url, '')), '') is null
    then
      raise exception 'Deleting an approved expense screenshot requires an approved correction request'
        using errcode = '42501';
    end if;
  end if;

  if member_role is null or member_role not in ('owner', 'partner', 'employee') then
    raise exception 'Only company members can edit expenses'
      using errcode = '42501';
  end if;

  if member_role = 'employee'
    and old.created_by is distinct from auth.uid()
    and not approved_correction
  then
    raise exception 'Employees can only edit their own expenses'
      using errcode = '42501';
  end if;

  if member_role = 'partner'
    and old.created_by is distinct from auth.uid()
    and not approved_correction
  then
    if (to_jsonb(new) - array[
      'status', 'rejection_reason', 'updated_at', 'version'
    ]) is distinct from (to_jsonb(old) - array[
      'status', 'rejection_reason', 'updated_at', 'version'
    ]) then
      raise exception 'Partners can only edit expenses they created'
        using errcode = '42501';
    end if;

    if not (
      (old.status = 'pending' and new.status = 'approved' and new.rejection_reason is null)
      or (old.status = 'pending' and new.status = 'rejected')
      or (old.status = 'rejected' and new.status = 'pending' and new.rejection_reason is null)
    ) then
      raise exception 'Partners can only approve, reject, or reopen team expenses'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists expenses_guard_partner_updates on public.expenses;
drop trigger if exists expenses_guard_mutations on public.expenses;
create trigger expenses_guard_mutations
  before insert or update on public.expenses
  for each row execute function public.guard_expense_mutations();

create or replace function public.capture_expense_audit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  row_company_id uuid;
  row_expense_id uuid;
  audit_action text;
  audit_reason text;
  before_row jsonb;
  after_row jsonb;
begin
  if tg_op = 'INSERT' then
    row_company_id := new.company_id;
    row_expense_id := new.id;
    audit_action := 'expense_created';
    after_row := to_jsonb(new);
  elsif tg_op = 'UPDATE' then
    row_company_id := new.company_id;
    row_expense_id := new.id;
    before_row := to_jsonb(old);
    after_row := to_jsonb(new);
    if old.voided_at is null and new.voided_at is not null then
      audit_action := 'expense_voided';
      audit_reason := new.void_reason;
    elsif coalesce(current_setting('workbills.approved_correction', true), '') = 'true' then
      audit_action := 'expense_correction_approved';
      audit_reason := current_setting('workbills.expense_change_reason', true);
    elsif old.status is distinct from new.status then
      audit_action := 'expense_status_changed';
      if new.status = 'rejected' then
        audit_reason := new.rejection_reason;
      end if;
    else
      audit_action := 'expense_updated';
    end if;
  else
    row_company_id := old.company_id;
    row_expense_id := old.id;
    audit_action := 'expense_deleted';
    before_row := to_jsonb(old);
  end if;

  insert into public.expense_audit_log (
    company_id, expense_id, actor_user_id, actor_email, action, reason,
    before_data, after_data
  ) values (
    row_company_id, row_expense_id, auth.uid(),
    nullif(auth.jwt() ->> 'email', ''), audit_action, audit_reason,
    before_row, after_row
  );

  return null;
end;
$$;

drop trigger if exists expenses_capture_audit on public.expenses;
create trigger expenses_capture_audit
  after insert or update or delete on public.expenses
  for each row execute function public.capture_expense_audit();

drop policy if exists "Expense hard deletes are prohibited" on public.expenses;
create policy "Expense hard deletes are prohibited"
  on public.expenses as restrictive for delete to authenticated
  using (false);

create or replace function public.void_expense(p_expense_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  expense_row public.expenses%rowtype;
  member_role text;
  member_project_ids text[];
begin
  if length(trim(coalesce(p_reason, ''))) < 4 then
    raise exception 'Enter a reason with at least four characters'
      using errcode = '22023';
  end if;

  select * into expense_row
  from public.expenses
  where id = p_expense_id
  for update;
  if not found then
    raise exception 'Expense not found'
      using errcode = 'P0002';
  end if;
  if expense_row.voided_at is not null then
    raise exception 'This expense is already voided'
      using errcode = '55000';
  end if;

  select u.role, u.project_ids into member_role, member_project_ids
  from public.users u
  where u.company_id = expense_row.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;

  if member_role is null then
    raise exception 'You are not a member of this company'
      using errcode = '42501';
  end if;
  if coalesce(member_project_ids, '{}'::text[]) <> '{}'::text[]
    and (
      expense_row.project_id is null
      or not (expense_row.project_id::text = any(member_project_ids))
    )
  then
    raise exception 'You are not assigned to this project'
      using errcode = '42501';
  end if;
  if not (
    member_role = 'owner'
    or (
      member_role = 'partner'
      and expense_row.created_by = auth.uid()
    )
    or (
      member_role = 'employee'
      and expense_row.created_by = auth.uid()
      and expense_row.status = 'pending'
    )
  ) then
    raise exception 'You do not have permission to void this expense'
      using errcode = '42501';
  end if;

  if public.is_expense_period_closed(expense_row.company_id, expense_row.date::text) then
    raise exception 'Reopen the closed expense period before voiding this entry'
      using errcode = '55000';
  end if;

  perform set_config('workbills.authorized_void', 'true', true);
  update public.expenses
  set voided_at = clock_timestamp(),
      voided_by = auth.uid(),
      void_reason = trim(p_reason)
  where id = p_expense_id;
  perform set_config('workbills.authorized_void', 'false', true);

  return expense_row.version + 1;
end;
$$;

create or replace function public.void_expenses(p_expense_ids uuid[], p_reason text)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  expense_id uuid;
  voided_count integer := 0;
begin
  if coalesce(array_length(p_expense_ids, 1), 0) = 0
    or array_length(p_expense_ids, 1) > 100
  then
    raise exception 'Select between one and 100 expenses'
      using errcode = '22023';
  end if;

  foreach expense_id in array p_expense_ids loop
    perform public.void_expense(expense_id, p_reason);
    voided_count := voided_count + 1;
  end loop;

  return voided_count;
end;
$$;

create or replace function public.request_expense_correction(
  p_expense_id uuid,
  p_reason text,
  p_proposed_data jsonb,
  p_expected_version integer
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  expense_row public.expenses%rowtype;
  member_role text;
  member_project_ids text[];
  request_id uuid;
  editable_data jsonb;
begin
  if length(trim(coalesce(p_reason, ''))) < 4 then
    raise exception 'Enter a correction reason with at least four characters'
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_proposed_data) <> 'object'
    or not (p_proposed_data ?& array[
      'date', 'person', 'description', 'amount', 'category',
      'partner', 'photo_url', 'project_id'
    ])
    or p_proposed_data - array[
      'date', 'person', 'description', 'amount', 'category',
      'partner', 'photo_url', 'project_id'
    ] <> '{}'::jsonb
  then
    raise exception 'The correction contains unsupported fields'
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_proposed_data -> 'amount') <> 'number'
    or (p_proposed_data ->> 'amount')::numeric <= 0
  then
    raise exception 'Enter a valid positive expense amount'
      using errcode = '22023';
  end if;

  select * into expense_row
  from public.expenses
  where id = p_expense_id
  for update;
  if not found or expense_row.voided_at is not null then
    raise exception 'This expense is unavailable for correction'
      using errcode = 'P0002';
  end if;
  if expense_row.status <> 'approved' then
    raise exception 'Only approved expenses can use the correction workflow'
      using errcode = '55000';
  end if;
  if expense_row.version <> p_expected_version then
    raise exception 'This expense changed. Refresh it before requesting a correction.'
      using errcode = '40001';
  end if;

  select u.role, u.project_ids into member_role, member_project_ids
  from public.users u
  where u.company_id = expense_row.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
  if member_role = 'partner' and expense_row.created_by is distinct from auth.uid() then
    raise exception 'Partners can request corrections only for expenses they created'
      using errcode = '42501';
  end if;
  if member_role = 'employee' and expense_row.created_by is distinct from auth.uid() then
    raise exception 'Employees can request corrections only for expenses they created'
      using errcode = '42501';
  end if;
  if member_role is null or member_role not in ('owner', 'partner', 'employee') then
    raise exception 'Only company members can request approved-expense corrections'
      using errcode = '42501';
  end if;
  lock table public.expense_change_requests in row exclusive mode;
  if coalesce(member_project_ids, '{}'::text[]) <> '{}'::text[]
    and (
      expense_row.project_id is null
      or not (expense_row.project_id::text = any(member_project_ids))
    )
  then
    raise exception 'You are not assigned to this project'
      using errcode = '42501';
  end if;
  if public.is_expense_period_closed(expense_row.company_id, expense_row.date::text) then
    raise exception 'Reopen the closed expense period before requesting a correction'
      using errcode = '55000';
  end if;
  perform public.expense_period_start(p_proposed_data ->> 'date');
  if public.is_expense_period_closed(expense_row.company_id, p_proposed_data ->> 'date') then
    raise exception 'The correction date falls in a closed period'
      using errcode = '55000';
  end if;
  if p_proposed_data ->> 'project_id' is not null
    and not exists (
      select 1 from public.projects p
      where p.company_id = expense_row.company_id
        and p.id::text = p_proposed_data ->> 'project_id'
    )
  then
    raise exception 'Choose a project from this company'
      using errcode = '22023';
  end if;
  if coalesce(member_project_ids, '{}'::text[]) <> '{}'::text[]
    and (
      p_proposed_data ->> 'project_id' is null
      or not (p_proposed_data ->> 'project_id' = any(member_project_ids))
    )
  then
    raise exception 'You cannot move this expense outside your assigned projects'
      using errcode = '42501';
  end if;

  editable_data := jsonb_build_object(
    'date', expense_row.date,
    'person', expense_row.person,
    'description', expense_row.description,
    'amount', expense_row.amount,
    'category', expense_row.category,
    'partner', expense_row.partner,
    'photo_url', expense_row.photo_url,
    'project_id', expense_row.project_id
  );
  if editable_data = p_proposed_data then
    raise exception 'No changes were made to this expense'
      using errcode = '22023';
  end if;

  insert into public.expense_change_requests (
    company_id, expense_id, project_id, requested_by, requested_by_email,
    reason, expected_version, before_data, proposed_data
  ) values (
    expense_row.company_id, expense_row.id, expense_row.project_id,
    auth.uid(), nullif(auth.jwt() ->> 'email', ''),
    trim(p_reason), expense_row.version, editable_data, p_proposed_data
  )
  returning id into request_id;

  insert into public.expense_audit_log (
    company_id, expense_id, actor_user_id, actor_email, action, reason,
    before_data, after_data
  ) values (
    expense_row.company_id, expense_row.id, auth.uid(),
    nullif(auth.jwt() ->> 'email', ''), 'expense_correction_requested',
    trim(p_reason), editable_data, p_proposed_data
  );

  return request_id;
end;
$$;

create or replace function public.review_expense_correction(
  p_request_id uuid,
  p_approve boolean,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  request_row public.expense_change_requests%rowtype;
  expense_row public.expenses%rowtype;
  member_role text;
  member_project_ids text[];
begin
  select * into request_row
  from public.expense_change_requests
  where id = p_request_id
  for update;
  if not found or request_row.status <> 'pending' then
    raise exception 'This correction request is no longer pending'
      using errcode = '55000';
  end if;
  if request_row.requested_by = auth.uid() then
    raise exception 'You cannot review your own correction request'
      using errcode = '42501';
  end if;

  select u.role, u.project_ids into member_role, member_project_ids
  from public.users u
  where u.company_id = request_row.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
  if member_role is null or member_role not in ('owner', 'partner') then
    raise exception 'Only owners and partners can review correction requests'
      using errcode = '42501';
  end if;
  if coalesce(member_project_ids, '{}'::text[]) <> '{}'::text[]
    and (
      request_row.project_id is null
      or not (request_row.project_id::text = any(member_project_ids))
      or request_row.proposed_data ->> 'project_id' is null
      or not (request_row.proposed_data ->> 'project_id' = any(member_project_ids))
    )
  then
    raise exception 'You are not assigned to this project'
      using errcode = '42501';
  end if;
  if not p_approve and length(trim(coalesce(p_reason, ''))) < 4 then
    raise exception 'Enter a reason for rejecting this correction'
      using errcode = '22023';
  end if;

  select * into expense_row
  from public.expenses
  where id = request_row.expense_id
  for update;
  if not found or expense_row.voided_at is not null
    or expense_row.status <> 'approved'
    or expense_row.version <> request_row.expected_version
  then
    raise exception 'The expense changed after this request. Refresh and submit a new correction.'
      using errcode = '40001';
  end if;
  if public.is_expense_period_closed(expense_row.company_id, expense_row.date::text)
    or public.is_expense_period_closed(
      expense_row.company_id,
      request_row.proposed_data ->> 'date'
    )
  then
    raise exception 'Reopen the closed expense period before reviewing this correction'
      using errcode = '55000';
  end if;

  if p_approve then
    perform set_config('workbills.approved_correction', 'true', true);
    perform set_config('workbills.expense_change_reason', request_row.reason, true);
    update public.expenses
    set date = request_row.proposed_data ->> 'date',
        person = request_row.proposed_data ->> 'person',
        description = request_row.proposed_data ->> 'description',
        amount = (request_row.proposed_data ->> 'amount')::numeric,
        category = request_row.proposed_data ->> 'category',
        partner = request_row.proposed_data ->> 'partner',
        photo_url = request_row.proposed_data ->> 'photo_url',
        project_id = request_row.proposed_data ->> 'project_id'
    where id = request_row.expense_id;
    perform set_config('workbills.approved_correction', 'false', true);
    perform set_config('workbills.expense_change_reason', '', true);
  end if;

  update public.expense_change_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp(),
      review_reason = case when p_approve then null else trim(p_reason) end
  where id = p_request_id;

  if not p_approve then
    insert into public.expense_audit_log (
      company_id, expense_id, actor_user_id, actor_email, action, reason,
      before_data, after_data
    ) values (
      request_row.company_id, request_row.expense_id, auth.uid(),
      nullif(auth.jwt() ->> 'email', ''), 'expense_correction_rejected',
      trim(p_reason), to_jsonb(request_row),
      jsonb_set(to_jsonb(request_row), '{status}', '"rejected"'::jsonb)
    );
  end if;
end;
$$;

create or replace function public.close_expense_period(
  p_company_id uuid,
  p_period_start date
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor_role text;
  pending_count integer;
begin
  if p_period_start is null or extract(day from p_period_start) <> 1
    or p_period_start >= date_trunc('month', current_date)::date + interval '1 month'
  then
    raise exception 'Choose the current month or an earlier month'
      using errcode = '22023';
  end if;

  select u.role into actor_role
  from public.users u
  where u.company_id = p_company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
  if actor_role is distinct from 'owner' then
    raise exception 'Only the owner can close an expense period'
      using errcode = '42501';
  end if;

  -- Keep pending checks atomic with the period lock against concurrent writes.
  lock table public.expense_change_requests in share row exclusive mode;
  lock table public.expenses in share row exclusive mode;

  select count(*) into pending_count
  from public.expenses e
  where e.company_id = p_company_id
    and e.voided_at is null
    and e.status = 'pending'
    and public.expense_period_start(e.date::text) = p_period_start;
  if pending_count > 0 then
    raise exception 'Resolve all pending expenses before closing this period'
      using errcode = '55000';
  end if;

  if exists (
    select 1 from public.expense_change_requests r
    where r.company_id = p_company_id
      and r.status = 'pending'
      and (
        public.expense_period_start(r.before_data ->> 'date') = p_period_start
        or public.expense_period_start(r.proposed_data ->> 'date') = p_period_start
      )
  ) then
    raise exception 'Resolve pending correction requests before closing this period'
      using errcode = '55000';
  end if;

  insert into public.expense_periods (
    company_id, period_start, closed_at, closed_by,
    reopened_at, reopened_by, reopen_reason
  ) values (
    p_company_id, p_period_start, clock_timestamp(), auth.uid(),
    null, null, null
  )
  on conflict (company_id, period_start) do update
  set closed_at = excluded.closed_at,
      closed_by = excluded.closed_by,
      reopened_at = null,
      reopened_by = null,
      reopen_reason = null;

  insert into public.expense_audit_log (
    company_id, actor_user_id, actor_email, action, after_data
  ) values (
    p_company_id, auth.uid(), nullif(auth.jwt() ->> 'email', ''),
    'expense_period_closed', jsonb_build_object('period_start', p_period_start)
  );
end;
$$;

create or replace function public.reopen_expense_period(
  p_company_id uuid,
  p_period_start date,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor_role text;
  previous_state jsonb;
begin
  if length(trim(coalesce(p_reason, ''))) < 4 then
    raise exception 'Enter a reason for reopening the period'
      using errcode = '22023';
  end if;

  select u.role into actor_role
  from public.users u
  where u.company_id = p_company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
  if actor_role is distinct from 'owner' then
    raise exception 'Only the owner can reopen an expense period'
      using errcode = '42501';
  end if;

  select to_jsonb(p) into previous_state
  from public.expense_periods p
  where p.company_id = p_company_id
    and p.period_start = p_period_start
    and p.closed_at is not null
  for update;
  if previous_state is null then
    raise exception 'This period is not currently closed'
      using errcode = '55000';
  end if;

  update public.expense_periods
  set closed_at = null,
      closed_by = null,
      reopened_at = clock_timestamp(),
      reopened_by = auth.uid(),
      reopen_reason = trim(p_reason)
  where company_id = p_company_id
    and period_start = p_period_start;

  insert into public.expense_audit_log (
    company_id, actor_user_id, actor_email, action, reason,
    before_data, after_data
  ) values (
    p_company_id, auth.uid(), nullif(auth.jwt() ->> 'email', ''),
    'expense_period_reopened', trim(p_reason), previous_state,
    jsonb_build_object('period_start', p_period_start, 'closed_at', null)
  );
end;
$$;

revoke all on function public.is_expense_period_closed(uuid, text) from public;
revoke all on function public.void_expense(uuid, text) from public;
revoke all on function public.void_expenses(uuid[], text) from public;
revoke all on function public.request_expense_correction(uuid, text, jsonb, integer) from public;
revoke all on function public.review_expense_correction(uuid, boolean, text) from public;
revoke all on function public.close_expense_period(uuid, date) from public;
revoke all on function public.reopen_expense_period(uuid, date, text) from public;

grant execute on function public.void_expense(uuid, text) to authenticated;
grant execute on function public.void_expenses(uuid[], text) to authenticated;
grant execute on function public.request_expense_correction(uuid, text, jsonb, integer) to authenticated;
grant execute on function public.review_expense_correction(uuid, boolean, text) to authenticated;
grant execute on function public.close_expense_period(uuid, date) to authenticated;
grant execute on function public.reopen_expense_period(uuid, date, text) to authenticated;

notify pgrst, 'reload schema';
