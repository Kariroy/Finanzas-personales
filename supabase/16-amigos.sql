-- Libro de Gastos — parte 16: amigos (se agregan por email)
-- Supabase → SQL Editor → New query → pegar TODO → Run. Se puede volver a correr.
--
-- Se manda una solicitud a un email. Si esa persona tiene cuenta (o la crea después con
-- ese email) la ve en la app y la acepta. Nadie se entera de si un email tiene cuenta.
-- Con un amigo (o alguien con quien ya compartís un grupo) se puede anotar
-- «Pagué del otro» y sumarlo a un grupo sin código.

create table if not exists public.friends (
  id             uuid primary key default gen_random_uuid(),
  requester      uuid not null references auth.users(id) on delete cascade,
  requester_name text not null check (length(requester_name) <= 40),
  email          text not null check (length(email) <= 254),
  addressee      uuid references auth.users(id) on delete cascade,
  addressee_name text check (length(addressee_name) <= 40),
  status         text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at     timestamptz not null default now(),
  unique (requester, email)
);
create index if not exists friends_email_idx on public.friends(email);
create index if not exists friends_addressee_idx on public.friends(addressee);

-- Mi email, solo si está confirmado.
create or replace function public.my_email()
returns text
language sql stable security definer set search_path = public
as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null;
$$;

-- ¿Es amigo mío o compartimos algún grupo?
create or replace function public.is_contact(other uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.shares_group(other) or exists (
    select 1 from public.friends
    where status = 'accepted'
      and ((requester = auth.uid() and addressee = other) or (addressee = auth.uid() and requester = other))
  );
$$;

-- Mandar solicitud. Si esa persona ya me había mandado una, quedan amigos directamente.
create or replace function public.friend_request(friend_email text, my_name text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  mail text := lower(trim(friend_email));
  mine text := public.my_email();
  nm text := left(coalesce(nullif(trim(my_name), ''), 'Alguien'), 40);
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if mail is null or mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Email inválido'; end if;
  if mail = mine then raise exception 'Es tu propio email'; end if;
  update public.friends f set status = 'accepted', addressee = auth.uid(), addressee_name = nm
    where f.status = 'pending' and f.email = mine
      and f.requester in (select id from auth.users where lower(email) = mail and email_confirmed_at is not null);
  if found then return 'accepted'; end if;
  if (select count(*) from public.friends where requester = auth.uid() and status = 'pending') >= 50 then
    raise exception 'Demasiadas solicitudes pendientes';
  end if;
  insert into public.friends (requester, requester_name, email) values (auth.uid(), nm, mail)
    on conflict (requester, email) do nothing;
  return 'pending';
end;
$$;

create or replace function public.friend_accept(request_id uuid, my_name text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.friends
    set status = 'accepted', addressee = auth.uid(),
        addressee_name = left(coalesce(nullif(trim(my_name), ''), 'Alguien'), 40)
    where id = request_id and status = 'pending' and email = public.my_email() and requester <> auth.uid();
  if not found then raise exception 'Solicitud no encontrada'; end if;
end;
$$;

-- Sumar un contacto a un grupo. Con pending_member, ocupa ese lugar «sin unirse»
-- y hereda los gastos que ya estaban a su nombre.
create or replace function public.add_contact_to_group(gid uuid, contact uuid, contact_name text, pending_member uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_group_member(gid) then raise exception 'No sos parte del grupo'; end if;
  if contact = auth.uid() or not public.is_contact(contact) then raise exception 'No es tu amigo'; end if;
  if exists (select 1 from public.group_members where group_id = gid and user_id = contact) then return; end if;
  if pending_member is not null then
    update public.group_members
      set user_id = contact, name = left(coalesce(nullif(trim(contact_name), ''), name), 40)
      where id = pending_member and group_id = gid and user_id is null;
    if not found then raise exception 'Ese lugar ya está ocupado'; end if;
  else
    insert into public.group_members (group_id, user_id, name)
      values (gid, contact, left(coalesce(nullif(trim(contact_name), ''), 'Integrante'), 40));
  end if;
end;
$$;

revoke all on function public.my_email() from public, anon;
revoke all on function public.is_contact(uuid) from public, anon;
revoke all on function public.friend_request(text, text) from public, anon;
revoke all on function public.friend_accept(uuid, text) from public, anon;
revoke all on function public.add_contact_to_group(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.my_email() to authenticated;
grant execute on function public.is_contact(uuid) to authenticated;
grant execute on function public.friend_request(text, text) to authenticated;
grant execute on function public.friend_accept(uuid, text) to authenticated;
grant execute on function public.add_contact_to_group(uuid, uuid, text, uuid) to authenticated;

-- Las filas se crean y aceptan solo con las funciones de arriba; cada lado puede verlas y borrarlas.
alter table public.friends enable row level security;
revoke all on public.friends from anon, authenticated;
grant select, delete on public.friends to authenticated;
drop policy if exists friends_select on public.friends;
create policy friends_select on public.friends for select to authenticated
  using (auth.uid() in (requester, addressee) or (status = 'pending' and email = public.my_email()));
drop policy if exists friends_delete on public.friends;
create policy friends_delete on public.friends for delete to authenticated
  using (auth.uid() in (requester, addressee) or (status = 'pending' and email = public.my_email()));

-- Deudas («Pagué del otro»): ahora también con amigos, no solo con quien compartís grupo.
drop policy if exists debts_insert on public.debts;
create policy debts_insert on public.debts for insert to authenticated
  with check (
    created_by = auth.uid()
    and (creditor_user = auth.uid() or debtor_user = auth.uid())
    and (creditor_user is null or creditor_user = auth.uid() or public.is_contact(creditor_user))
    and (debtor_user is null or debtor_user = auth.uid() or public.is_contact(debtor_user))
  );
drop policy if exists debts_update on public.debts;
create policy debts_update on public.debts for update to authenticated
  using (auth.uid() in (created_by, creditor_user, debtor_user))
  with check (
    (creditor_user = auth.uid() or debtor_user = auth.uid())
    and (creditor_user is null or creditor_user = auth.uid() or public.is_contact(creditor_user))
    and (debtor_user is null or debtor_user = auth.uid() or public.is_contact(debtor_user))
  );

do $rt$
begin
  alter publication supabase_realtime add table public.friends;
exception when duplicate_object then null;
end
$rt$;
