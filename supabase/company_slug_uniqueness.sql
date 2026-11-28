-- Enforce normalized, globally unique company workspace slugs.

create unique index if not exists companies_slug_unique
  on public.companies (lower(btrim(slug)))
  where slug is not null;

create or replace function public.normalize_company_slug()
returns trigger
language plpgsql
as $$
begin
  if new.slug is null then
    raise exception 'Company slug is required';
  end if;
  if new.slug !~ '^[a-z0-9][a-z0-9-]*[a-z0-9]$' then
    raise exception 'Invalid company slug';
  end if;
  if lower(new.slug) in ('app', 'admin', 'login', 'register', 'api', 'manifest', 'sw', 'demo') then
    raise exception 'Reserved company slug';
  end if;
  new.slug := lower(btrim(new.slug));
  return new;
end;
$$;

drop trigger if exists normalize_company_slug on public.companies;
create trigger normalize_company_slug
  before insert or update of slug on public.companies
  for each row execute function public.normalize_company_slug();
