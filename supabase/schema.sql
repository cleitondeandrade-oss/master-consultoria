-- Master Consultoria: banco multi-cliente com isolamento por linha (RLS).
-- Cada usuario pertence a um cliente (ou e administrador). Um cliente so le as linhas do proprio client_id.

create schema if not exists private;

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  role text not null check (role in ('admin', 'client')),
  client_id uuid references public.clients (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (role = 'admin' or client_id is not null)
);

-- Convite de uso unico: quem se cadastra precisa informar um codigo valido.
create table public.invites (
  code text primary key,
  role text not null default 'client' check (role in ('admin', 'client')),
  client_id uuid references public.clients (id) on delete cascade,
  note text,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  used_by uuid,
  check (role = 'admin' or client_id is not null)
);

create table public.periods (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  label text not null,
  start_date date,
  end_date date,
  published boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, client_id),
  unique (client_id, label)
);

-- Resumo da comissao por pessoa. desc_retornos e digitado a mao pelo administrador.
create table public.commission_summary (
  id bigint generated always as identity primary key,
  period_id uuid not null,
  client_id uuid not null,
  person text not null,
  kind text not null check (kind in ('lubrificador', 'balcao')),
  produtos numeric(14, 2) not null default 0,
  servicos numeric(14, 2) not null default 0,
  cambios numeric(14, 2) not null default 0,
  desc_retornos numeric(14, 2) not null default 0,
  sort int not null default 0,
  foreign key (period_id, client_id) references public.periods (id, client_id) on delete cascade
);

create table public.commission_items (
  id bigint generated always as identity primary key,
  period_id uuid not null,
  client_id uuid not null,
  section text not null,
  code text not null,
  description text,
  param_lub numeric(14, 2) not null default 0,
  param_balcao numeric(14, 2) not null default 0,
  person text not null,
  qty numeric(14, 3) not null default 0,
  lub_value numeric(14, 2) not null default 0,
  balcao_value numeric(14, 2) not null default 0,
  sort int not null default 0,
  foreign key (period_id, client_id) references public.periods (id, client_id) on delete cascade
);

-- Vendas por vendedor. E o destino da futura integracao por API do sistema de cada cliente.
create table public.sales_items (
  id bigint generated always as identity primary key,
  period_id uuid not null,
  client_id uuid not null,
  seller text not null,
  code text not null,
  description text,
  qty numeric(14, 3) not null default 0,
  total_cost numeric(14, 2) not null default 0,
  total_sale numeric(14, 2) not null default 0,
  foreign key (period_id, client_id) references public.periods (id, client_id) on delete cascade
);

create index on public.periods (client_id);
create index on public.commission_summary (period_id);
create index on public.commission_items (period_id);
create index on public.sales_items (period_id);
create index on public.profiles (client_id);

-- Funcoes auxiliares (fora do schema exposto pela API).
create function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.profiles where user_id = (select auth.uid()) and role = 'admin') $$;

create function private.my_client() returns uuid
language sql stable security definer set search_path = ''
as $$ select client_id from public.profiles where user_id = (select auth.uid()) $$;

create function private.period_visible(p uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.periods where id = p and published and client_id = (select private.my_client())) $$;

-- Cadastro: so entra quem tem convite valido. O perfil nasce ja ligado ao cliente do convite.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  inv public.invites%rowtype;
begin
  select * into inv from public.invites
   where code = new.raw_user_meta_data ->> 'invite_code' and used_at is null
   for update;
  if not found then
    raise exception 'Convite invalido ou ja utilizado';
  end if;
  insert into public.profiles (user_id, email, role, client_id)
  values (new.id, new.email, inv.role, inv.client_id);
  update public.invites set used_at = now(), used_by = new.id where code = inv.code;
  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function private.handle_new_user();

revoke all on function private.handle_new_user() from public;
revoke all on function private.is_admin() from public;
revoke all on function private.my_client() from public;
revoke all on function private.period_visible(uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.my_client() to authenticated;
grant execute on function private.period_visible(uuid) to authenticated;

-- Permissoes: nada para visitante anonimo; usuario logado passa pelas politicas abaixo.
revoke all on public.clients, public.profiles, public.invites, public.periods,
  public.commission_summary, public.commission_items, public.sales_items from anon, authenticated;
grant select, insert, update, delete on public.clients, public.profiles, public.invites, public.periods,
  public.commission_summary, public.commission_items, public.sales_items to authenticated;

alter table public.clients enable row level security;
alter table public.profiles enable row level security;
alter table public.invites enable row level security;
alter table public.periods enable row level security;
alter table public.commission_summary enable row level security;
alter table public.commission_items enable row level security;
alter table public.sales_items enable row level security;

-- Administrador (Master Consultoria): acesso total.
create policy admin_all on public.clients for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy admin_all on public.profiles for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy admin_all on public.invites for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy admin_all on public.periods for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy admin_all on public.commission_summary for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy admin_all on public.commission_items for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy admin_all on public.sales_items for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- Cliente: somente leitura, somente o proprio cliente, somente periodos publicados.
create policy client_read on public.clients for select to authenticated
  using (id = (select private.my_client()));
create policy own_profile on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));
create policy client_read on public.periods for select to authenticated
  using (published and client_id = (select private.my_client()));
create policy client_read on public.commission_summary for select to authenticated
  using (client_id = (select private.my_client()) and private.period_visible(period_id));
create policy client_read on public.commission_items for select to authenticated
  using (client_id = (select private.my_client()) and private.period_visible(period_id));
create policy client_read on public.sales_items for select to authenticated
  using (client_id = (select private.my_client()) and private.period_visible(period_id));
