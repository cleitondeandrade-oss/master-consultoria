-- Validacao do periodo pelo cliente: OK ou inconforme.
create table public.period_validations (
  period_id uuid primary key,
  client_id uuid not null,
  status text not null check (status in ('ok', 'inconforme')),
  note text,
  validated_by uuid,
  validated_at timestamptz not null default now(),
  foreign key (period_id, client_id) references public.periods (id, client_id) on delete cascade
);

-- Quem validou e quando sao gravados pelo banco, nao pelo navegador.
create function private.stamp_validation() returns trigger
language plpgsql set search_path = ''
as $$ begin
  new.validated_at := now();
  new.validated_by := (select auth.uid());
  return new;
end $$;
revoke all on function private.stamp_validation() from public;

create trigger stamp_validation before insert or update on public.period_validations
for each row execute function private.stamp_validation();

revoke all on public.period_validations from anon, authenticated;
grant select, insert, update, delete on public.period_validations to authenticated;
alter table public.period_validations enable row level security;

create policy admin_all on public.period_validations for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy client_read on public.period_validations for select to authenticated
  using (client_id = (select private.my_client()) and private.period_visible(period_id));
create policy client_insert on public.period_validations for insert to authenticated
  with check (client_id = (select private.my_client()) and private.period_visible(period_id));
create policy client_update on public.period_validations for update to authenticated
  using (client_id = (select private.my_client()) and private.period_visible(period_id))
  with check (client_id = (select private.my_client()) and private.period_visible(period_id));
