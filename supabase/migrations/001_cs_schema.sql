-- HEXA 3D CAR STUDIO — schema (all objects prefixed cs_ so they live beside other apps in the same project)

-- ---------- roles ----------
create table if not exists public.cs_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'customer' check (role in ('customer','staff','admin')),
  full_name text,
  phone text,
  created_at timestamptz not null default now()
);

create or replace function public.cs_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.cs_profiles where id = auth.uid()), 'anon')
$$;
create or replace function public.cs_is_admin() returns boolean
language sql stable security definer set search_path = public as $$ select public.cs_role() = 'admin' $$;
create or replace function public.cs_is_staff() returns boolean
language sql stable security definer set search_path = public as $$ select public.cs_role() in ('admin','staff') $$;

-- creates the caller's profile on first sign-in (no trigger on auth.users, so other apps in this project are untouched)
create or replace function public.cs_me() returns public.cs_profiles
language plpgsql security definer set search_path = public as $$
declare p public.cs_profiles;
begin
  if auth.uid() is null then return null; end if;
  insert into public.cs_profiles(id) values (auth.uid()) on conflict (id) do nothing;
  select * into p from public.cs_profiles where id = auth.uid();
  return p;
end $$;

-- ---------- branches / settings ----------
create table if not exists public.cs_branches (
  id uuid primary key default gen_random_uuid(),
  name_ar text not null, name_en text not null,
  city text, phone text, whatsapp text, map_url text,
  erp_ref text, active boolean not null default true, sort int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.cs_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  is_public boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ---------- vehicles ----------
create table if not exists public.cs_vehicles (
  id uuid primary key default gen_random_uuid(),
  brand text not null, model text not null, year int,
  category text not null default 'sedan',
  size_class text not null default 'sedan' check (size_class in ('sedan','suv','large')),
  model_path text, model_format text,
  interior_model_path text,
  preview_path text,
  part_map jsonb not null default '{}'::jsonb,       -- { "<mesh name>": "<part key>" }
  material_map jsonb not null default '{}'::jsonb,   -- { "paint": ["<material name>"], ... }
  model_meta jsonb not null default '{}'::jsonb,     -- validation results: tris, meshes, bbox, textures
  processing_status text not null default 'no_model'
    check (processing_status in ('no_model','processing','review','approved','rejected')),
  license_info jsonb not null default '{}'::jsonb,   -- { source, license, url, purchased_at, notes }
  source text not null default 'admin' check (source in ('admin','ai','customer')),
  active boolean not null default false,
  sort int not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cs_vehicle_images (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.cs_vehicles(id) on delete cascade,
  bucket text not null default 'cs-uploads',
  path text not null,
  view text not null default 'other'
    check (view in ('front','rear','left','right','front34','rear34','interior','other')),
  mime text, size_bytes int,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------- AI conversion jobs ----------
create table if not exists public.cs_ai_jobs (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.cs_vehicles(id) on delete cascade,
  provider text not null,
  provider_task_id text,
  status text not null default 'queued'
    check (status in ('queued','submitted','processing','succeeded','importing','imported','failed','canceled','awaiting_config')),
  progress int not null default 0,
  image_ids uuid[] not null default '{}',
  options jsonb not null default '{}'::jsonb,
  attempts int not null default 0,
  max_attempts int not null default 3,
  last_error text,
  result_path text,
  thumbnail_url text,
  next_poll_at timestamptz not null default now(),
  requested_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cs_ai_jobs_poll on public.cs_ai_jobs(status, next_poll_at);

-- ---------- materials ----------
create table if not exists public.cs_finishes (
  key text primary key,
  name_ar text not null, name_en text not null,
  category text not null check (category in ('glossy','matte','satin','metallic','chrome','carbon','color_shift','colored_ppf')),
  params jsonb not null default '{}'::jsonb,  -- metalness, roughness, clearcoat, clearcoatRoughness, iridescence, texture
  active boolean not null default true, sort int not null default 0
);
create table if not exists public.cs_colors (
  id uuid primary key default gen_random_uuid(),
  name_ar text not null, name_en text not null,
  hex text not null check (hex ~ '^#[0-9a-fA-F]{6}$'),
  finish_key text references public.cs_finishes(key) on delete set null,
  active boolean not null default true, sort int not null default 0
);
create table if not exists public.cs_ppf_types (
  key text primary key,
  name_ar text not null, name_en text not null,
  kind text not null check (kind in ('clear_gloss','matte','colored')),
  params jsonb not null default '{}'::jsonb,
  active boolean not null default true, sort int not null default 0
);
create table if not exists public.cs_tint_films (
  id uuid primary key default gen_random_uuid(),
  name_ar text not null, name_en text not null,
  hex text not null default '#0b0d10',
  reflectivity numeric not null default 0.2,
  active boolean not null default true, sort int not null default 0
);

-- ---------- services & pricing (prices are entered by admins only) ----------
create table if not exists public.cs_services (
  key text primary key,
  category text not null check (category in ('ppf','tint','ceramic','color_change','wrap','other')),
  name_ar text not null, name_en text not null,
  pricing_mode text not null default 'per_vehicle' check (pricing_mode in ('per_vehicle','per_part','per_window')),
  erp_ref text,
  active boolean not null default true, sort int not null default 0
);
create table if not exists public.cs_prices (
  id uuid primary key default gen_random_uuid(),
  service_key text not null references public.cs_services(key) on delete cascade,
  size_class text not null check (size_class in ('sedan','suv','large')),
  part_key text,             -- null = whole vehicle / per window when pricing_mode = per_window
  branch_id uuid references public.cs_branches(id) on delete cascade,  -- null = all branches
  price numeric(12,2) not null check (price >= 0),
  currency text not null default 'SAR',
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create unique index if not exists cs_prices_uniq on public.cs_prices
  (service_key, size_class, coalesce(part_key,''), coalesce(branch_id::text,''));

create table if not exists public.cs_packages (
  id uuid primary key default gen_random_uuid(),
  name_ar text not null, name_en text not null,
  size_class text not null check (size_class in ('sedan','suv','large')),
  items jsonb not null default '[]'::jsonb,   -- [{service_key, part_key}]
  price numeric(12,2) not null check (price >= 0),
  branch_id uuid references public.cs_branches(id) on delete cascade,
  active boolean not null default true
);
create table if not exists public.cs_discounts (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  kind text not null check (kind in ('percent','fixed')),
  value numeric(12,2) not null check (value >= 0),
  valid_from timestamptz, valid_to timestamptz,
  max_uses int, used int not null default 0,
  active boolean not null default true
);

-- ---------- designs & quotations ----------
create table if not exists public.cs_designs (
  id uuid primary key default gen_random_uuid(),
  short_id text unique not null default substr(md5(gen_random_uuid()::text),1,8),
  vehicle_id uuid not null references public.cs_vehicles(id) on delete cascade,
  user_id uuid,
  name text,
  config jsonb not null,
  created_at timestamptz not null default now()
);
create table if not exists public.cs_quotations (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  design_id uuid references public.cs_designs(id) on delete set null,
  vehicle_id uuid references public.cs_vehicles(id) on delete set null,
  user_id uuid,
  customer_name text not null, phone text not null, email text,
  branch_id uuid references public.cs_branches(id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  unpriced jsonb not null default '[]'::jsonb,
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  currency text not null default 'SAR',
  discount_code text,
  status text not null default 'new' check (status in ('new','contacted','booked','closed','cancelled')),
  notes text,
  erp_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- integration ----------
create table if not exists public.cs_api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null, prefix text not null, key_hash text not null unique,
  scopes text[] not null default '{read,write}',
  active boolean not null default true,
  last_used_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.cs_integration_logs (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('in','out')),
  event text not null, url text,
  payload jsonb, status_code int, response text, error text,
  attempt int not null default 0, done boolean not null default false,
  next_retry_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.cs_rate (
  id bigint generated always as identity primary key,
  bucket text not null, created_at timestamptz not null default now()
);
create index if not exists cs_rate_idx on public.cs_rate(bucket, created_at);

-- ---------- updated_at ----------
create or replace function public.cs_touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists cs_vehicles_touch on public.cs_vehicles;
create trigger cs_vehicles_touch before update on public.cs_vehicles for each row execute function public.cs_touch();
drop trigger if exists cs_ai_jobs_touch on public.cs_ai_jobs;
create trigger cs_ai_jobs_touch before update on public.cs_ai_jobs for each row execute function public.cs_touch();
drop trigger if exists cs_quotes_touch on public.cs_quotations;
create trigger cs_quotes_touch before update on public.cs_quotations for each row execute function public.cs_touch();

-- ---------- RLS ----------
do $$ declare t text; begin
  foreach t in array array['cs_profiles','cs_branches','cs_settings','cs_vehicles','cs_vehicle_images','cs_ai_jobs',
    'cs_finishes','cs_colors','cs_ppf_types','cs_tint_films','cs_services','cs_prices','cs_packages','cs_discounts',
    'cs_designs','cs_quotations','cs_api_keys','cs_integration_logs','cs_rate'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- profiles
create policy cs_profiles_self on public.cs_profiles for select using (id = auth.uid() or public.cs_is_admin());
create policy cs_profiles_admin on public.cs_profiles for all using (public.cs_is_admin()) with check (public.cs_is_admin());

-- public catalog: anyone reads active rows, admins manage
create policy cs_branches_read on public.cs_branches for select using (active or public.cs_is_staff());
create policy cs_branches_admin on public.cs_branches for all using (public.cs_is_admin()) with check (public.cs_is_admin());
create policy cs_settings_read on public.cs_settings for select using (is_public or public.cs_is_admin());
create policy cs_settings_admin on public.cs_settings for all using (public.cs_is_admin()) with check (public.cs_is_admin());
create policy cs_vehicles_read on public.cs_vehicles for select
  using ((active and processing_status = 'approved') or public.cs_is_staff() or created_by = auth.uid());
create policy cs_vehicles_admin on public.cs_vehicles for all using (public.cs_is_admin()) with check (public.cs_is_admin());
create policy cs_vimg_read on public.cs_vehicle_images for select using (public.cs_is_staff() or created_by = auth.uid());
create policy cs_vimg_admin on public.cs_vehicle_images for all using (public.cs_is_admin()) with check (public.cs_is_admin());
create policy cs_ai_read on public.cs_ai_jobs for select using (public.cs_is_staff() or requested_by = auth.uid());
create policy cs_ai_admin on public.cs_ai_jobs for all using (public.cs_is_admin()) with check (public.cs_is_admin());

do $$ declare t text; begin
  foreach t in array array['cs_finishes','cs_colors','cs_ppf_types','cs_tint_films','cs_services','cs_packages'] loop
    execute format('create policy %I on public.%I for select using (active or public.cs_is_admin())', t||'_read', t);
    execute format('create policy %I on public.%I for all using (public.cs_is_admin()) with check (public.cs_is_admin())', t||'_admin', t);
  end loop;
end $$;
create policy cs_prices_read on public.cs_prices for select using (active or public.cs_is_admin());
create policy cs_prices_admin on public.cs_prices for all using (public.cs_is_admin()) with check (public.cs_is_admin());
create policy cs_discounts_admin on public.cs_discounts for all using (public.cs_is_admin()) with check (public.cs_is_admin());

-- designs: readable by link; created only through the studio edge function (service role)
create policy cs_designs_read on public.cs_designs for select using (true);
create policy cs_designs_admin on public.cs_designs for all using (public.cs_is_admin()) with check (public.cs_is_admin());
-- quotations: staff and the owner read; created only through the edge function
create policy cs_quotes_read on public.cs_quotations for select using (public.cs_is_staff() or user_id = auth.uid());
create policy cs_quotes_staff on public.cs_quotations for update using (public.cs_is_staff()) with check (public.cs_is_staff());
create policy cs_quotes_admin on public.cs_quotations for delete using (public.cs_is_admin());
-- integration: admins only
create policy cs_keys_admin on public.cs_api_keys for all using (public.cs_is_admin()) with check (public.cs_is_admin());
create policy cs_logs_admin on public.cs_integration_logs for all using (public.cs_is_admin()) with check (public.cs_is_admin());
-- cs_rate: no policies => service role only

grant execute on function public.cs_me() to authenticated;

-- ---------- storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('cs-public','cs-public', true, 104857600,
    array['model/gltf-binary','model/gltf+json','application/octet-stream','image/jpeg','image/png','image/webp']),
  ('cs-uploads','cs-uploads', false, 20971520, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy cs_public_admin_write on storage.objects for insert to authenticated
  with check (bucket_id = 'cs-public' and public.cs_is_admin());
create policy cs_public_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'cs-public' and public.cs_is_admin());
create policy cs_public_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cs-public' and public.cs_is_admin());
create policy cs_uploads_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cs-uploads' and (public.cs_is_admin() or (storage.foldername(name))[1] = auth.uid()::text));
create policy cs_uploads_read on storage.objects for select to authenticated
  using (bucket_id = 'cs-uploads' and (public.cs_is_staff() or (storage.foldername(name))[1] = auth.uid()::text));
create policy cs_uploads_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cs-uploads' and public.cs_is_admin());
