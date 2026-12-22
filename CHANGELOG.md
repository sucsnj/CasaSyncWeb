# Changelog

Todas as mudanças notáveis deste projeto são registradas neste arquivo.

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adere ao [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [1.3.2] - 2026-12-15

### Alterado

- **Bridge do shell com patch imediato:** os eventos do Realtime agora aplicam a linha direto no bundle (tarefas, itens do baú, recompensas e resgates) para a UI responder na hora; a invalidação com `refetchType: 'all'` fica como reconciliação em background. Debounce reduzido para 250 ms e cooldown para 800 ms. Mantém a consistência sem a lentidão percebida.

## [1.3.1] - 2026-12-15

### Corrigido

- **"Piscada" de cache antigo ao abrir o app:** dados restaurados do IndexedDB de uma sessão anterior ficavam visíveis por alguns segundos antes da revalidação. Agora um gate (`shouldHoldRestoredData`) mantém o skeleton até a primeira resposta chegar (offline continua mostrando o cache), e o bridge do shell revalida todo o escopo ao montar e ao reconectar. Também evita cancelar fetches em andamento na invalidação.

## [1.3.0] - 2026-12-15

### Adicionado

- **Realtime no shell + invalidação em background:** assinaturas de dados agora vivem também no `AppShell` (`HouseRealtimeBridge`), sempre montadas, e invalidam as chaves do cache com `refetchType: 'all'` e debounce/cooldown (`realtime-invalidation.ts`). Rotas fora da tela são atualizadas em background e voltam sem a "piscada" de cache antigo. Inclui empréstimos e castigos (SQL `docs/sql/realtime_loan_punishment.sql`, pendente de aplicação: RLS em `dependent_loans` + publication). Flush inicial e no evento `online` revalida apenas o que venceu.

## [1.2.2] - 2026-12-15

### Corrigido

- **Rota do aviso de anexo em inglês:** `src/app/abrir-anexo` renomeada para `src/app/open-attachment` (padrão de rotas em inglês do app). Todos os links, o proxy e as revalidações acompanham; a tela e os textos continuam em pt-BR.

## [1.2.1] - 2026-12-15

### Corrigido

- **Anexo HTML sem exigir login:** a tela de aviso (`/open-attachment`) e as rotas que servem o arquivo (`/api/task-attachment`, `/api/chest-item`) não pedem mais sessão. A aba nova não compartilha a sessão do app (ex.: navegador externo do Android), e o pedido de login conflitava com a regra de nunca digitar a senha do CasaSync numa página que exibe conteúdo de terceiros. O id do anexo (UUID) é a capacidade de acesso; o conteúdo continua isolado em origem opaca com CSP sandbox.

## [1.2.0] - 2026-12-15

### Alterado

- **Armazenamento da casa:** o peso contabilizado no orçamento de storage agora inclui todas as mídias da casa — recompensas, sugestões, conquistas, foto da casa, avatares e mensagens rápidas dos membros — e não só anexos de tarefa/baú. A tela de Configurações mostra o total real ocupado pela casa, e o card passou a se chamar "Armazenamento da casa".

## [1.1.0] - 2026-12-15

### Adicionado

- **Tarefa em espera editável:** a data limite pode ser alterada enquanto a tarefa está em espera; o decaimento fica pausado (valor congelado na entrada) e a reativação preserva o prazo se ele for futuro/válido (senão calcula `agora + padrão da casa`) com o relógio do decaimento reiniciado.
- **Restauro preservando dados:** ao restaurar uma tarefa aprovada, o prazo definido no restauro (ou o atual, se futuro) é mantido em vez de sempre ser sobrescrito, e os pontos válidos (do formulário ou atuais) são preservados; o decaimento reinicia pausado.

### Corrigido

- Formulário de reutilização de tarefa aprovada ignorava prazo e pontos editados no restauro.

## [1.0.0] - 2026-12-15

Primeira versão consolidada do CasaSync: o app web (Next.js) e o app Android (Capacitor) chegam à paridade de funcionalidades com o estado atual do repositório. O repositório não tinha versões publicadas antes (o `package.json` marcava `0.1.0` de desenvolvimento e o Android um placeholder `1.0`), então **1.0.0** é o marco honesto do primeiro release estável; adotar `1.3.0` implicaria duas versões menores anteriores que nunca existiram.

### Adicionado

- **Base multi-tenant de casas, tarefas e recompensas:** cadastro/login por username (e-mails sintéticos), casas com PIN de entrada e casa ativa, cargos ADMIN/DEPENDENTE, criação e atribuição de tarefas, conclusão pelo dependente, aprovação/desaprovação, adiamento com justificativa, tarefa "não entregue" (penalidade) e "em espera", restauração de tarefas, decaimento de pontos por prazo, catálogo de recompensas com sugestões, resgates (aprovar/rejeitar/cancelar) e limites diários/mensais.
- **Notificações e mensagem rápida:** sino em tempo real entre ADMIN e dependente, push web, mensagem rápida do dependente para os tutores (texto ou imagem, com retenção e capacidade configuráveis).
- **Configurações por casa (`house_settings`):** prazos/SLA de tarefas, regras de adiamento, decaimento, limites de tarefas e de texto, fuso horário por casa, silenciamento/retenção de notificações, economia de pontos e anexos.
- **Conquistas gamificadas:** métricas por casa, níveis, resgate de recompensa, concessão manual e destaque no menu.
- **Comunicados da casa:** avisos agendados que o dependente precisa confirmar, com fila, confirmação por palavra e recorrência no fuso da casa.
- **Baú e anexos em sandbox:** acervo de arquivos por casa, anexos em tarefas espelhando o baú, arquivos HTML servidos em origem opaca com aviso e fricção, limites de tamanho/peso por casa e upload protegido.
- **Castigo do dependente:** aviso ou castigo com duração, indicador no cabeçalho e histórico.
- **Capacitor + push híbrido:** empacotamento Android, integração de FCM nativo além do Web Push, ícones e gestos nativos.
- **Cache local-first 0ms:** migração para TanStack Query com persistência em IndexedDB por tenant, telas como shells estáticos, leituras via Server Actions e Realtime alimentando invalidação/patches do cache.
- **Login biométrico multi-conta:** cofre local com Capacitor, sessão secundária dedicada e isolamento de tokens por conta.
- **Empréstimo de pontos:** recompensa especial que credita o valor e cria uma dívida amortizada automaticamente a cada tarefa aprovada, com juros configuráveis (mínimo de 20% do valor, percentual da casa com piso de 5%), snapshot dos termos no pedido, quitação manual e andamento na navbar e na visão geral.
- **Suíte de testes (Vitest):** testes unitários e de integração para regras, actions, decaimento, fuso, comunicados, anexos, cofre biométrico, tenant-scope e empréstimo.

### Alterado

- Middleware substituído por proxy (`src/proxy.ts`) conforme convenção do Next 16.
- Recompensas ganharam descrição, busca, agrupamento de resgates, badges e filtros; tarefas ganharam editor de texto rico, chips de prazo e modalidades de filtro.
- Interface revisitada para telas grandes (masonry/pinterest) e formulários com acionamento por teclado.

### Corrigido

- Diversas correções de datas e fusos, uploads bloqueados por políticas do storage, navegação presa em modais, notificações duplicadas e bugs de sincronização/rollback otimista.

### Segurança

- Escritas sensíveis centralizadas no service role com autorização derivada da sessão e transições guardadas; isolamento por tenant validado em leituras cross-role; Realtime com `setAuth` da sessão; PIN do sistema para operações críticas (anexos, pontos).
