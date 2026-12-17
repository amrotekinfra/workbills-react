-- Run in Supabase SQL Editor after expense_integrity_controls.sql.
-- Allows direct updates to approved expenses for safe fields (description, notes,
-- category, date, person, project, attaching/replacing receipt screenshot), while
-- still requiring correction approval when amount changes or an existing screenshot is deleted.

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
  if tg_op = 'UPDATE'
    and old.status = 'approved'
    and new.amount is not distinct from old.amount
  then
    new.status := old.status;
    new.approval_required := old.approval_required;
    return new;
  end if;

  select u.role
  into member_role
  from public.users u
  where u.company_id = new.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;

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

drop policy if exists "Employees can update own pending expenses" on public.expenses;
create policy "Employees can update own pending expenses"
  on public.expenses for update to authenticated
  using (
    expenses.status in ('pending', 'approved')
    and expenses.created_by = auth.uid()
    and exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'employee'
    )
  )
  with check (
    expenses.created_by = auth.uid()
    and exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'employee'
    )
    and (
      expenses.status = 'approved'
      or (
        expenses.amount > coalesce((
          select c.employee_auto_approval_limit
          from public.companies c
          where c.id = expenses.company_id
        ), 30000)
        and expenses.status = 'pending'
        and expenses.approval_required = true
      )
    )
  );

drop policy if exists "Expense updates limited to managers or pending owners" on public.expenses;
create policy "Expense updates limited to managers or pending owners"
  on public.expenses as restrictive for update to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and (
          u.role = 'owner'
          or (
            u.role = 'partner'
            and (
              expenses.created_by = auth.uid()
              or expenses.status in ('pending', 'rejected')
            )
          )
          or (
            u.role = 'employee'
            and expenses.created_by = auth.uid()
            and expenses.status in ('pending', 'approved')
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and (
          u.role in ('owner', 'partner')
          or (
            u.role = 'employee'
            and expenses.created_by = auth.uid()
            and (
              expenses.status = 'approved'
              or (
                expenses.amount > coalesce((
                  select c.employee_auto_approval_limit
                  from public.companies c
                  where c.id = expenses.company_id
                ), 30000)
                and expenses.status = 'pending'
                and expenses.approval_required = true
              )
            )
          )
        )
    )
  );
