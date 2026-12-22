# Estado do Projeto — CasaSync Web

## Status Atual
Migração **SWR/Local-First** (Fases 0–4 + 3.1–3.4) **concluída**. Cache cliente persistido em IndexedDB por tenant (`@tanstack/react-query` + `@tanstack/react-query-persist-client` + `idb-keyval`); telas principais como shells estáticos; dados reais via Server Actions `*-reads.ts` com autorização derivada da sessão; Realtime → invalidação/patch no cache. Ver `docs/adr/0029-tanstack-query-cache-com-persistencia-indexeddb.md` e `docs/architecture.md`.

## Tarefas Futuras
- **Cache Components (Next 16)** — segunda camada SWR: ativação incremental somente se o ADR-0029 for revisado e um novo ADR for aprovado explicitamente. Avaliação existente concluiu **não ativar agora**.
- Monitorar regressões de **`settings` sob uso real** — `settings-admin.tsx` foi a última tela a faze migração; o padrão de 15 tipos de setting permanece complexo.
- **UI regressões humanas** — as telas novas em `src/components/screens/*` e o shell `(app)/layout.tsx` devem ser revisados em Android real (Capacitor) antes de publicar; o banner offline validou no web, mas o fluxo nativo foi corrigido por `@capacitor/network` e ainda não testado em dispositivo físico nesta sessão.
- **Testes automatizados (Vitest):** suíte em `src/**/__tests__` (task-decay, biometric-vault, comunicados, tenant-scope/tasks). Verificação: `npm run lint → npm run typecheck → npm test → npm run build`.
- **Remover assinaturas Realtime duplicadas das telas** depois que o `HouseRealtimeBridge` (`src/components/dashboard/house-realtime-bridge.tsx`) estiver validado em uso real: rewards-admin/dependent, tasks-admin/dependent, chest-admin/dependent, achievements-admin/dependent e comunicados-admin. As assinaturas de notificação (sino/toast/overlay) permanecem.
- **SQL pendente no Supabase:** `docs/sql/realtime_loan_punishment.sql` (RLS + policy em `dependent_loans` e publication Realtime de `dependent_loans`/`dependent_punishments`) para o bridge receber eventos de empréstimo/castigo.
