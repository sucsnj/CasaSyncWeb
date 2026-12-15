# Regras de Negócio — CasaSync Web

## 1. Ciclo de Vida de Tarefas & Decaimento
- **Ciclo:** Dependente conclui (`COMPLETED`) → ADMIN aprova (credita pontos) ou desaprova (`PENDING`).
- **Atraso / Penalidade (`NOT_DELIVERED`):** ADMIN marca tarefa atrasada; debita pontos imediatamente do dependente (saldo pode ficar negativo). Reabrir via adiamento/edição zera os pontos da tarefa (`points = 0`) sem devolver os pontos debitados.
- **Em Espera (`ON_HOLD`):** Pausa tarefas (`PENDING/IN_PROGRESS/NOT_DELIVERED`). Esconde da lista do dependente e descarta adiamentos pendentes. O decaimento fica **pausado** (valor corrente congelado na entrada) e a **data limite continua editável** durante a espera. Reativação volta para `PENDING`: preserva o prazo se estiver futuro/válido (editado na espera), senão usa `now + defaultDueDays`; o relógio do decaimento reinicia.
- **Restauração (`APPROVED → PENDING`):** `restoreTask` reinicia o ciclo com o decaimento pausado (relógio reiniciado): preserva o prazo definido no restauro se futuro/válido (senão o prazo atual se ainda futuro, ou `now + defaultDueDays`) e mantém os pontos válidos (do formulário ou atuais).
- **Decaimento de Pontos (`task-decay.ts`):** Perde pontos a cada janela (`periodHours`) a partir de `decay_started_at`. Ponto de piso = 0. Aceitar adiamento reseta o relógio e fixa o valor corrente como nova base.

## 2. Recompensas & Resgates
- **Ciclo:** Dependente solicita → ADMIN aprova (`PENDING → APPROVED`, debita saldo) ou rejeita (`REJECTED`).
- **Sugestões:** Dependente envia sugestões; aprovação pelo ADMIN converte em recompensa real.
- **Desativação:** Recompensas inativas (`active = false`) ficam indisponíveis na loja e bloqueiam novos resgates.
- **Empréstimo de Pontos (`rewards.type = 'loan'`):** Recompensa especial que credita `loan_amount` ao ser aprovada e cria um `dependent_loans` ativo (`installment_amount` congelado na aprovação; dívida inicial = `loan_amount + loan_interest`, com juros mínimo configurável pela casa em Configurações → Economia de pontos, piso 5%, default 20%, arredondado para cima e elevado automaticamente). Os termos do empréstimo (valor/parcela/juros) são congelados no **pedido** (`reward_redemptions.loan_*`) e a aprovação usa esse snapshot. Cada tarefa aprovada amortiza `min(parcela, restante)` do saldo (pode ficar negativo) até quitar (`paid`). Gestão de recompensas loan (criar/editar/reativar) e novos pedidos ficam bloqueados enquanto houver empréstimo ativo ou pedido pendente do dependente; ADMIN pode quitar manualmente (desconta todo o restante de uma vez). O toggle "Juros do empréstimo" pode desligar a feature: recompensas loan são inativadas, pedidos pendentes rejeitados e criar/editar/resgatar é bloqueado (empréstimo ativo continua amortizando); ao religar, as recompensas loan só são reativadas se não houver dívida ativa ou pedido pendente.

## 3. Notificações & Mensagens Rápidas
- **Notificações:** Best-effort em `src/utils/notifications.ts`. Limpeza lazy por retenção (`notification_retention`).
- **Mensagem Rápida (`QUICK_MESSAGE`):**
  - Exclusivo Dependente → ADMINs (máx. 2 acumuladas por dependente).
  - Texto (≤100 chars) ou Imagem (Supabase Storage `/messages`).
  - Apagadas automaticamente após X dias (`readRetentionDays`) a partir da leitura por pelo menos um ADMIN.

## 4. Conquistas Gamificadas (`/achievements`)
- **Métricas:** Progresso rastreado via `dependent_stats` através de `registerAchievementProgress`.
- **Tipos:** 
  - *Repetíveis:* Acumulam progresso, sobem nível no resgate (`claimAchievementReward`), zeram o progresso do ciclo e pagam valor proporcional ao nível.
  - *Não Repetíveis:* Resgatáveis apenas no Nível 1.
- **Ajuste Manual:** ADMIN pode ajustar progresso de conquistas de métrica `MANUAL`.

## 5. Comunicados da Casa (`/dashboard/admin/comunicados`)
- **Exibição:** Apenas no render server-side (sem Realtime). Exibe em overlay bloqueante (`comunicado-overlay.tsx`) até o dependente confirmar.
- **Repetição:** Agendamento recalculado por dependente a cada confirmação via fuso da casa. A âncora é a **ocorrência agendada** (`last_occurrence_at`), não o instante da digitação: confirmação atrasada não desloca a agenda e ocorrências perdidas são puladas. "Zerar confirmações" volta à 1ª exibição.