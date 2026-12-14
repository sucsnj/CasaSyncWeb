-- Empréstimo de Pontos (recompensa tipo loan) + amortização automática.
-- Aplicar manualmente no dashboard do Supabase (SQL editor).
--
-- Regras:
-- - `rewards.type = 'loan'` identifica recompensa de empréstimo (NULL = genérica).
-- - `loan_amount` = montante creditado na aprovação do resgate.
-- - `loan_installment` = parcela máxima abatida por tarefa aprovada.
-- - `dependent_loans` controla a dívida ativa por dependente (escopo individual,
--   nunca por casa). Apenas 1 empréstimo ativo por dependente.

alter table public.rewards
  add column if not exists type text,
  add column if not exists loan_amount integer,
  add column if not exists loan_installment integer;

alter table public.rewards drop constraint if exists rewards_type_check;
alter table public.rewards
  add constraint rewards_type_check check (type is null or type = 'loan');

alter table public.rewards drop constraint if exists rewards_loan_amount_check;
alter table public.rewards
  add constraint rewards_loan_amount_check
  check (loan_amount is null or loan_amount >= 1);

alter table public.rewards drop constraint if exists rewards_loan_installment_check;
alter table public.rewards
  add constraint rewards_loan_installment_check
  check (loan_installment is null or loan_installment >= 1);

alter table public.rewards drop constraint if exists rewards_loan_fields_check;
alter table public.rewards
  add constraint rewards_loan_fields_check
  check (
    (type is null and loan_amount is null and loan_installment is null)
    or
    (type = 'loan' and loan_amount is not null and loan_installment is not null and loan_installment <= loan_amount)
  );

create table if not exists public.dependent_loans (
  id uuid primary key default gen_random_uuid(),
  dependent_id uuid not null references public.profiles(id) on delete cascade,
  reward_id uuid not null references public.rewards(id) on delete restrict,
  initial_amount integer not null check (initial_amount >= 1),
  remaining_amount integer not null check (remaining_amount >= 0),
  installment_amount integer not null check (installment_amount >= 1),
  status text not null check (status in ('active', 'paid')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dependent_loans_dependent_status_idx
  on public.dependent_loans (dependent_id, status);

-- Garante no máximo 1 empréstimo ativo por dependente.
create unique index if not exists dependent_loans_one_active_per_dependent_idx
  on public.dependent_loans (dependent_id)
  where status = 'active';

-- Confirmação (opcional):
-- select column_name, data_type, is_nullable from information_schema.columns
-- where table_schema='public' and table_name='rewards' and column_name in ('type','loan_amount','loan_installment');
-- select * from public.dependent_loans limit 10;
