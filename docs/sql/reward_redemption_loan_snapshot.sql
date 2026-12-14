-- Snapshot dos termos do empréstimo no momento do PEDIDO de resgate.
-- Aplicar manualmente no dashboard do Supabase (SQL editor).
--
-- Guarda valor/parcela/juros vigentes quando o dependente pede o empréstimo:
-- edições posteriores na recompensa (ou mudança do juros mínimo nas
-- configurações) não alteram um pedido pendente. A aprovação usa este snapshot
-- e só cai para os valores atuais da recompensa em pedidos antigos (null).

alter table public.reward_redemptions
  add column if not exists loan_amount integer,
  add column if not exists loan_installment integer,
  add column if not exists loan_interest integer;

alter table public.reward_redemptions drop constraint if exists reward_redemptions_loan_snapshot_check;
alter table public.reward_redemptions
  add constraint reward_redemptions_loan_snapshot_check
  check (
    (loan_amount is null and loan_installment is null and loan_interest is null)
    or
    (
      loan_amount is not null
      and loan_amount >= 1
      and loan_installment is not null
      and loan_installment >= 1
      and coalesce(loan_interest, 0) >= 0
      and loan_installment <= loan_amount + coalesce(loan_interest, 0)
    )
  );
