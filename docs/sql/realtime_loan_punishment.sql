-- Realtime de empréstimos e castigos no bridge do shell.
-- Aplicar manualmente no dashboard do Supabase (SQL editor).
--
-- `dependent_loans` foi criada sem RLS em `reward_loans.sql`: antes de entrar na
-- publication (o Realtime respeita RLS), habilitar RLS + policy de SELECT para os
-- membros da casa do dependente. Sem isso, qualquer cliente com a anon key
-- receberia linhas de todas as casas.
--
-- O castigo (`dependent_punishments`) já tem RLS desde a criação; aqui só se
-- garante a publication do Realtime.

alter table public.dependent_loans enable row level security;

drop policy if exists dependent_loans_select_house_members on public.dependent_loans;
create policy dependent_loans_select_house_members
  on public.dependent_loans
  for select to authenticated
  using (
    exists (
      select 1
      from public.house_members target
      join public.house_members viewer on viewer.house_id = target.house_id
      where target.profile_id = dependent_loans.dependent_id
        and viewer.profile_id = auth.uid()
    )
  );

-- Idempotente: só adiciona à publication se a tabela ainda não estiver nela.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'dependent_loans'
  ) then
    alter publication supabase_realtime add table public.dependent_loans;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'dependent_punishments'
  ) then
    alter publication supabase_realtime add table public.dependent_punishments;
  end if;
end $$;
