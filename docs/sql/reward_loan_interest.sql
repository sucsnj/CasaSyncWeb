-- Juros no empréstimo de pontos.
-- Aplicar manualmente no dashboard do Supabase (SQL editor).
--
-- `loan_interest` = juros cobrados sobre o empréstimo. O dependente RECEBE
-- `loan_amount` e PAGA `loan_amount + loan_interest` (dívida inicial do
-- `dependent_loans`). Ex.: valor 100, juros 20, parcela 20 -> 6 tarefas.

alter table public.rewards
  add column if not exists loan_interest integer;

alter table public.rewards drop constraint if exists rewards_loan_interest_check;
alter table public.rewards
  add constraint rewards_loan_interest_check
  check (loan_interest is null or loan_interest >= 0);

-- Revalida os campos de empréstimo incluindo juros: parcela <= total.
alter table public.rewards drop constraint if exists rewards_loan_fields_check;
alter table public.rewards
  add constraint rewards_loan_fields_check
  check (
    (type is null and loan_amount is null and loan_installment is null and loan_interest is null)
    or
    (
      type = 'loan'
      and loan_amount is not null
      and loan_installment is not null
      and coalesce(loan_interest, 0) >= 0
      and loan_installment <= loan_amount + coalesce(loan_interest, 0)
    )
  );
