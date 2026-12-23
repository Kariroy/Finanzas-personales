-- Libro de Gastos — parte 17: avisos (notificaciones push) cuando otra persona anota algo que te corresponde
-- Supabase → SQL Editor → New query → pegar TODO → Run. Se puede volver a correr.
-- Además hace falta la Edge Function "gastos-avisos" (supabase/functions/gastos-avisos/), sin Verify JWT.
create extension if not exists pg_net;

-- Dispositivos que reciben avisos (uno por celular / navegador donde los activaste).
create table if not exists public.gastos_push (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint   text not null unique check (endpoint like 'https://%' and length(endpoint) < 1000),
  p256dh     text not null check (length(p256dh) < 200),
  auth       text not null check (length(auth) < 100),
  created_at timestamptz not null default now()
);
alter table public.gastos_push enable row level security;
drop policy if exists gastos_push_own on public.gastos_push;
create policy gastos_push_own on public.gastos_push for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.gastos_push from anon;
grant select, insert, update, delete on public.gastos_push to authenticated;

-- Claves de los avisos. Se generan solas (la función crea las VAPID la primera vez).
-- Sin políticas ni permisos: solo la usan el disparador y la función.
create table if not exists public.gastos_avisos_config (
  id          boolean primary key default true check (id),
  hook_secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vapid_public  text,
  vapid_private text
);
alter table public.gastos_avisos_config enable row level security;
revoke all on public.gastos_avisos_config from anon, authenticated;
insert into public.gastos_avisos_config (id) values (true) on conflict do nothing;

create or replace function public.avisar_movimiento()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb := to_jsonb(new);
  actor uuid := coalesce(auth.uid(), (r->>'created_by')::uuid, (r->>'user_id')::uuid);
  quien text; grupo text; plata text; detalle text; n int; items jsonb;
begin
  plata := '$' || replace(to_char(round((r->>'amount')::numeric), 'FM999,999,999,990'), ',', '.');
  detalle := nullif(trim(coalesce(r->>'description', '')), '');

  if tg_table_name = 'debts' then
    quien := case when actor = (r->>'creditor_user')::uuid then r->>'creditor_name' else r->>'debtor_name' end;
    select jsonb_agg(jsonb_build_object('user_id', x.uid,
      'title', quien || case r->>'kind'
        when 'gasto'    then case when x.debe then ' pagó algo tuyo' else ' anotó que te debe' end
        when 'prestamo' then case when x.debe then ' te prestó plata' else ' anotó que le prestaste' end
        else                 case when x.debe then ' anotó un pago tuyo' else ' te pagó' end end,
      'body', concat_ws(' · ', detalle, plata)))
    into items
    from (values ((r->>'debtor_user')::uuid, true), ((r->>'creditor_user')::uuid, false)) x(uid, debe)
    where x.uid is not null and x.uid <> actor;

  elsif r->>'group_id' is not null then
    select g.name into grupo from public.groups g where g.id = (r->>'group_id')::uuid;
    select m.name into quien from public.group_members m where m.group_id = (r->>'group_id')::uuid and m.user_id = actor;
    quien := coalesce(quien, 'Alguien');
    if tg_table_name = 'settlements' then
      select jsonb_agg(jsonb_build_object('user_id', m.user_id,
        'title', quien || case when m.id = (r->>'to_member')::uuid then ' te pagó' else ' anotó un pago tuyo' end,
        'body', plata || ' · ' || grupo))
      into items from public.group_members m
      where m.id in ((r->>'from_member')::uuid, (r->>'to_member')::uuid) and m.user_id <> actor;
    else
      select count(*) into n from public.group_members m where m.group_id = (r->>'group_id')::uuid;
      select jsonb_agg(jsonb_build_object('user_id', m.user_id,
        'title', quien || ' anotó un gasto en ' || grupo,
        'body', concat_ws(' · ', detalle, plata,
          case when r->>'split_type' = 'equitativo' then
                 'te toca $' || replace(to_char(round((r->>'amount')::numeric / n), 'FM999,999,999,990'), ',', '.')
               when m.id = (r->>'owed_by')::uuid then 'te toca todo'
               else 'lo pagaste vos' end)))
      into items from public.group_members m
      where m.group_id = (r->>'group_id')::uuid and m.user_id <> actor
        and (r->>'split_type' = 'equitativo' or m.id in ((r->>'paid_by')::uuid, (r->>'owed_by')::uuid));
    end if;
  end if;

  if items is not null and exists (
    select 1 from public.gastos_push p where p.user_id in (select (i->>'user_id')::uuid from jsonb_array_elements(items) i)
  ) then
    perform net.http_post(
      url     := 'https://qfmxdtwjexiobxpysrag.supabase.co/functions/v1/gastos-avisos',
      headers := jsonb_build_object('Content-Type', 'application/json',
                   'x-avisos-secret', (select c.hook_secret from public.gastos_avisos_config c)),
      body    := jsonb_build_object('items', items, 'tag', tg_table_name || '-' || (r->>'id'))
    );
  end if;
  return null;
exception when others then
  -- Un aviso que falla nunca tiene que impedir que se guarde el movimiento.
  raise warning 'avisar_movimiento: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.avisar_movimiento() from public, anon, authenticated;

drop trigger if exists avisar_debts on public.debts;
create trigger avisar_debts after insert on public.debts for each row execute function public.avisar_movimiento();
drop trigger if exists avisar_expenses on public.expenses;
create trigger avisar_expenses after insert on public.expenses for each row when (new.group_id is not null) execute function public.avisar_movimiento();
drop trigger if exists avisar_settlements on public.settlements;
create trigger avisar_settlements after insert on public.settlements for each row execute function public.avisar_movimiento();
