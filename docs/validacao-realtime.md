# Validação manual — Realtime no shell (`HouseRealtimeBridge`)

Objetivo: confirmar em uso real que o cache das rotas é atualizado **em background**
(sem a "piscada" de dado antigo ao voltar) e que nada regrediu, antes de remover
as assinaturas duplicadas das telas (`PROJECT_STATUS.md`).

## Preparação

- [ ] SQL `docs/sql/realtime_loan_punishment.sql` aplicado (RLS de `dependent_loans` + publication).
- [ ] Build/deploy atual em dois aparelhos (ou 2 navegadores/perfis distintos):
  - **A:** conta ADMIN da casa.
  - **B:** conta DEPENDENTE da mesma casa.
- [ ] Devtools disponível no aparelho B quando possível (`chrome://inspect` para WebView Android).
- [ ] Anotar casa e dependente usados (evita confundir cache de outra conta).

## Caso 1 — Voltar a uma rota após mudança em outra sessão (o bug original)

Em B, abrir a rota; em A, alterar o dado; em B, **sair e voltar** para a rota.
Resultado esperado: a rota volta **já com o dado novo** (sem render do antigo por ~1s).

- [ ] `/tasks` (A cria/edita/aprova tarefa)
- [ ] `/rewards` (A cria/edita/desativa recompensa e sugere resgate)
- [ ] `/chest` (A adiciona/edita/exclui item)
- [ ] `/achievements` (A cria/ajusta conquista)
- [ ] `/dashboard/admin/comunicados` (B envia mensagem rápida / confirma comunicado)
- [ ] `/dashboard/admin/houses` (B altera perfil/avatar; A expulsa outro membro)
- [ ] `/dashboard/dependent` (A altera pontos do dependente)

## Caso 2 — Sem piscada na tela ativa

Com a rota **aberta** em B enquanto A altera: a lista atualiza sem recarregar a
página e sem duplicar itens.

- [ ] Tarefa nova aparece uma vez
- [ ] Item editado atualiza no lugar
- [ ] Item excluído some

## Caso 3 — Empréstimo

- [ ] B pede empréstimo → A aprova → B vê: saldo creditado, dívida na navbar e na visão geral.
- [ ] A aprova tarefa de B → dívida diminui e o toast mostra a amortização.
- [ ] A quita em `/casas` → dívida some em B e B recebe a notificação "Empréstimo quitado".
- [ ] Recompensas de empréstimo inativadas após aprovação aparecem inativas em B.

## Caso 4 — Castigo

- [ ] A aplica castigo → indicador no cabeçalho de B aparece.
- [ ] A remove castigo → indicador some.

## Caso 5 — Offline → online

- [ ] B fica offline; A altera dados; B volta online e **depois** abre a rota → dado novo (flush no evento `online`).
- [ ] Banner offline continua aparecendo/sumindo corretamente.

## Caso 6 — App fechado/reaberto

- [ ] Fechar B, alterar em A, reabrir B e entrar em uma rota em cache → **skeleton** até a primeira resposta e então o dado novo (sem renderizar o antigo). Offline: mostra o cache na hora.

## Caso 7 — Troca de casa (ADMIN multi-casa)

- [ ] A alterna a casa ativa → nenhum dado da casa anterior aparece na nova.
- [ ] Voltar para a casa anterior → sem dado vazado da outra casa.

## Caso 8 — Logout/login

- [ ] Sair e entrar com outra conta no mesmo aparelho → nenhum dado da conta anterior (cache purgado).

## Caso 9 — Carga / canais

- [ ] Network: ao aprovar uma tarefa em A, B refaz no máximo **1 vez por chave** (debounce/cooldown), sem rajada.
- [ ] Console sem erros de Realtime além dos reaproveitamentos esperados (`[Realtime] Conectado: ...`).
- [ ] Sem loop de refetch (uma ação em A não gera refetch contínuo em B).

## Caso 10 — Regressões de notificação

- [ ] Sino de notificações, toast e overlay de alertas continuam funcionando.
- [ ] Overlay de comunicados continua bloqueando/confirmando.

## Critério de conclusão

Todos os casos marcados = remover as assinaturas Realtime duplicadas das telas
(rewards-admin/dependent, tasks-admin/dependent, chest-admin/dependent,
achievements-admin/dependent, comunicados-admin), mantendo as de notificação.

## Observações conhecidas

- Na **primeira abertura do app** o cache persistido de outra sessão fica no skeleton até a revalidação chegar (gate); offline ele é mostrado na hora.
- Casa não ativa de um ADMIN multi-casa só é revalidada ao ser visitada.
- A aba oculta continua revalidando (decisão: manter ativo com cooldown).
