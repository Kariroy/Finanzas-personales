-- Libro de Gastos — parte 15: presupuesto mensual por grupo
-- Supabase → SQL Editor → New query → pegar TODO → Run. Se puede volver a correr.
--
-- Cuánto piensan gastar por mes en el grupo (lo ven y lo cambian todos sus integrantes).
-- El presupuesto de "Personal" se guarda en la cuenta de cada uno, no hace falta tabla.

alter table public.groups add column if not exists budget numeric(14,2) check (budget is null or budget > 0);
-- La parte 3 solo deja editar el nombre del grupo: sumar el presupuesto.
grant update (budget) on public.groups to authenticated;
