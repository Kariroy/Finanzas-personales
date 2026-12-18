-- Libro de Gastos — parte 15: presupuesto mensual y categorías propias de cada grupo
-- Supabase → SQL Editor → New query → pegar TODO → Run. Se puede volver a correr.
--
-- Cuánto piensan gastar por mes en el grupo (lo ven y lo cambian todos sus integrantes).
-- El presupuesto de "Personal" se guarda en la cuenta de cada uno, no hace falta tabla.

alter table public.groups add column if not exists budget numeric(14,2) check (budget is null or budget > 0);
-- Categorías propias del grupo: lista de {id, name}. Vacío = las de siempre.
alter table public.groups add column if not exists categories jsonb;
-- La parte 3 solo deja editar el nombre del grupo: sumar presupuesto y categorías.
grant update (budget, categories) on public.groups to authenticated;
