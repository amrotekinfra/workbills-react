-- Run after expense_integrity_controls.sql.
-- Adds a private, company-scoped paid supplier invoice register linked to expenses.

create table if not exists public.paid_purchase_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  expense_id uuid not null unique references public.expenses(id) on delete restrict,
  invoice_number text not null,
  vendor text not null,
  invoice_date date not null,
  received_date date not null,
  paid_date date not null,
  amount numeric not null check (amount > 0),
  payment_method text not null
    check (payment_method in ('UPI', 'Cash', 'Bank Transfer', 'Cheque')),
  category text not null,
  description text not null,
  project_id text,
  partner text,
  photo_path text,
  add_to_inventory boolean not null default false,
  inventory_items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(inventory_items) = 'array'),
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create unique index if not exists paid_purchase_invoices_company_reference_idx
  on public.paid_purchase_invoices (
    company_id,
    lower(btrim(vendor)),
    upper(btrim(invoice_number))
  );

create index if not exists paid_purchase_invoices_company_paid_date_idx
  on public.paid_purchase_invoices (company_id, paid_date desc, created_at desc);

alter table public.paid_purchase_invoices enable row level security;
grant select on public.paid_purchase_invoices to authenticated;

drop policy if exists "Company members can read assigned paid purchase invoices"
  on public.paid_purchase_invoices;
create policy "Company members can read assigned paid purchase invoices"
  on public.paid_purchase_invoices for select to authenticated
  using (
    exists (
      select 1
      from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id = paid_purchase_invoices.company_id
        and u.role in ('owner', 'partner', 'employee')
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or (
            paid_purchase_invoices.project_id is not null
            and paid_purchase_invoices.project_id = any(u.project_ids)
          )
        )
        and (u.role <> 'employee' or paid_purchase_invoices.created_by = auth.uid())
    )
  );

create or replace function public.record_paid_purchase_invoice(
  p_company_id uuid,
  p_invoice_number text,
  p_vendor text,
  p_invoice_date date,
  p_received_date date,
  p_paid_date date,
  p_amount numeric,
  p_payment_method text,
  p_category text,
  p_description text,
  p_project_id text,
  p_partner_code text,
  p_photo_path text,
  p_add_to_inventory boolean,
  p_inventory_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor_role text;
  actor_project_ids text[];
  expense_id uuid;
  invoice_id uuid;
  expense_description text;
begin
  if auth.uid() is null or p_company_id is null then
    raise exception 'Sign in and select a company before recording an invoice'
      using errcode = '42501';
  end if;

  select u.role, u.project_ids
  into actor_role, actor_project_ids
  from public.users u
  where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    and u.company_id = p_company_id
  limit 1;

  if actor_role is null or actor_role not in ('owner', 'partner', 'employee') then
    raise exception 'You are not a member of this company'
      using errcode = '42501';
  end if;
  if p_invoice_number is null or length(btrim(p_invoice_number)) = 0
    or length(btrim(p_invoice_number)) > 100
    or p_vendor is null or length(btrim(p_vendor)) = 0
    or length(btrim(p_vendor)) > 200
    or p_description is null or length(btrim(p_description)) = 0
    or length(btrim(p_description)) > 500
    or p_category is null or length(btrim(p_category)) = 0
    or p_amount is null or p_amount <= 0
    or p_invoice_date is null or p_received_date is null or p_paid_date is null
  then
    raise exception 'Enter valid invoice details and a positive amount'
      using errcode = '22023';
  end if;
  if p_payment_method is null
    or p_payment_method not in ('UPI', 'Cash', 'Bank Transfer', 'Cheque')
  then
    raise exception 'Choose a supported payment method'
      using errcode = '22023';
  end if;
  if p_partner_code is not null
    and p_partner_code not in ('S', 'R', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8')
  then
    raise exception 'Choose a valid partner'
      using errcode = '22023';
  end if;
  if coalesce(actor_project_ids, '{}'::text[]) <> '{}'::text[]
    and (
      p_project_id is null
      or not (p_project_id = any(actor_project_ids))
    )
  then
    raise exception 'Choose a project assigned to your account'
      using errcode = '42501';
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
  if p_photo_path is not null
    and (
      split_part(p_photo_path, '/', 1) <> p_company_id::text
      or split_part(p_photo_path, '/', 2) <> auth.uid()::text
      or p_photo_path ~ '(^|/)\.\.?(/|$)'
    )
  then
    raise exception 'The invoice photo path is invalid'
      using errcode = '22023';
  end if;
  if p_inventory_items is null
    or jsonb_typeof(p_inventory_items) is distinct from 'array'
  then
    raise exception 'Invoice inventory details must be a list'
      using errcode = '22023';
  end if;
  if (coalesce(p_add_to_inventory, false) and jsonb_array_length(p_inventory_items) = 0)
    or (not coalesce(p_add_to_inventory, false) and jsonb_array_length(p_inventory_items) > 0)
  then
    raise exception 'Provide material quantities only when adding this invoice to inventory'
      using errcode = '22023';
  end if;
  if coalesce(p_add_to_inventory, false) and exists (
    select 1
    from jsonb_array_elements(p_inventory_items) as stock_item(item)
    where jsonb_typeof(stock_item.item) is distinct from 'object'
      or jsonb_typeof(stock_item.item -> 'materialId') is distinct from 'string'
      or length(btrim(stock_item.item ->> 'materialId')) = 0
      or jsonb_typeof(stock_item.item -> 'materialName') is distinct from 'string'
      or length(btrim(stock_item.item ->> 'materialName')) = 0
      or jsonb_typeof(stock_item.item -> 'unit') is distinct from 'string'
      or case
        when jsonb_typeof(stock_item.item -> 'quantity') = 'number'
          then (stock_item.item ->> 'quantity')::numeric <= 0
        else true
      end
  ) then
    raise exception 'Enter a valid material and positive quantity for each stock item'
      using errcode = '22023';
  end if;

  expense_description :=
    btrim(p_invoice_number) || ' — ' || btrim(p_description)
    || ' | 💳 ' || p_payment_method;

  insert into public.expenses (
    company_id, date, partner, person, description, amount, category,
    photo_url, project_id, created_by, status, approval_required
  ) values (
    p_company_id,
    to_char(p_paid_date, 'DD/MM/YYYY'),
    case when actor_role = 'employee' then null else p_partner_code end,
    btrim(p_vendor),
    expense_description,
    p_amount,
    btrim(p_category),
    null,
    p_project_id,
    auth.uid(),
    'pending',
    true
  )
  returning id into expense_id;

  insert into public.paid_purchase_invoices (
    company_id, expense_id, invoice_number, vendor, invoice_date, received_date,
    paid_date, amount, payment_method, category, description, project_id, partner,
    photo_path, add_to_inventory, inventory_items, created_by
  ) values (
    p_company_id, expense_id, btrim(p_invoice_number), btrim(p_vendor),
    p_invoice_date, p_received_date, p_paid_date, p_amount, p_payment_method,
    btrim(p_category), btrim(p_description), p_project_id,
    case when actor_role = 'employee' then null else p_partner_code end,
    p_photo_path, coalesce(p_add_to_inventory, false), p_inventory_items, auth.uid()
  )
  returning id into invoice_id;

  return invoice_id;
end;
$$;

revoke all on function public.record_paid_purchase_invoice(
  uuid, text, text, date, date, date, numeric, text, text, text,
  text, text, text, boolean, jsonb
) from public;
grant execute on function public.record_paid_purchase_invoice(
  uuid, text, text, date, date, date, numeric, text, text, text,
  text, text, text, boolean, jsonb
) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'paid-purchase-invoices',
  'paid-purchase-invoices',
  false,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Company members can upload their paid invoice photos"
  on storage.objects;
create policy "Company members can upload their paid invoice photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'paid-purchase-invoices'
    and exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id::text = split_part(name, '/', 1)
        and auth.uid()::text = split_part(name, '/', 2)
        and u.role in ('owner', 'partner', 'employee')
    )
  );

drop policy if exists "Company members can view assigned paid invoice photos"
  on storage.objects;
create policy "Company members can view assigned paid invoice photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'paid-purchase-invoices'
    and exists (
      select 1
      from public.paid_purchase_invoices i
      join public.users u
        on lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       and u.company_id = i.company_id
      where i.photo_path = name
        and u.role in ('owner', 'partner', 'employee')
        and (
          coalesce(u.project_ids, '{}'::text[]) = '{}'::text[]
          or (
            i.project_id is not null
            and i.project_id = any(u.project_ids)
          )
        )
        and (u.role <> 'employee' or i.created_by = auth.uid())
    )
  );

drop policy if exists "Company members can remove their unlinked paid invoice photos"
  on storage.objects;
create policy "Company members can remove their unlinked paid invoice photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'paid-purchase-invoices'
    and auth.uid()::text = split_part(name, '/', 2)
    and exists (
      select 1 from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id::text = split_part(name, '/', 1)
        and u.role in ('owner', 'partner', 'employee')
    )
    and not exists (
      select 1 from public.paid_purchase_invoices i
      where i.photo_path = name
    )
  );

notify pgrst, 'reload schema';
