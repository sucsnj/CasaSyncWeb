# Schema do Supabase (snapshot manual)

Fonte de verdade do código: `src/types/database.ts` (espelho manual). Para regenerar a partir do banco real quando o CLI estiver linkado ao projeto:

```bash
npx supabase gen types typescript --project-id <project-ref> > src/types/database.generated.ts
```

As migrações SQL **não ficam commitadas** (`supabase/*.sql` é gitignore; sem pasta `supabase/` no repo). Mudanças de schema são aplicadas manualmente no dashboard do Supabase — ver `AGENTS.md` §3. **Todos os scripts documentados aqui, no `PROJECT_STATUS.md` e nos ADRs (colunas de imagem — incl. `rewards.active` e `notifications.image_url`/`message_id` da mensagem rápida —, `reward_suggestions`, flags `extension_*`, enum `NOT_DELIVERED`, tabela `notifications` + policy + publication, bucket `casasync-media`, `tasks.decay_started_at`, as 3 colunas das conquistas, a tabela `house_settings` + policy, as tabelas `achievements`/`dependent_achievements` e a tabela `dependent_stats` + migração `COMPLETED_TASKS→TASKS_APPROVED`) já foram aplicados no projeto atual — **nada está pendente no banco**, exceto: (1) as tabelas de **comunicados** (`comunicados`/`comunicado_deliveries`, feature nova): o SQL em `docs/sql/comunicados.sql` **aguarda aplicação** no dashboard Supabase (ver seção "Comunicados" no topo do `PROJECT_STATUS.md`); (2) as 2 colunas do **anexo de tarefa** (`tasks.attachment_name`/`attachment_type`): SQL em `docs/sql/task_attachment.sql` **aguarda aplicação** (ver seção "Anexo de arquivo na tarefa" no topo do `PROJECT_STATUS.md`).

## Tabelas

### profiles
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | FK → auth.users (one-to-one) |
| username | text | único, lowercase (cadastro/login por username) |
| full_name | text | |
| avatar_url | text | |
| user_role | `user_role` | `ADMIN` \| `DEPENDENT` |
| points | int | saldo ao vivo (default 0) |
| created_at / updated_at | timestamptz | |

### houses
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| name | text | |
| code | text | PIN único gerado na criação (convite/co-controle; exibido/copiável nos cards) |
| owner_id | uuid FK → profiles | tutor/criador; **não** define controle (ver `house_members.role='ADMIN'`) |
| image_url | text | |
| created_at / updated_at | timestamptz | |

### house_members
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| house_id | uuid FK → houses | |
| profile_id | uuid FK → profiles | |
| role | `member_role` | `ADMIN` \| `DEPENDENT`; `ADMIN` = dono **ou** co-gerente (entrou via PIN) |
| created_at / updated_at | timestamptz | |

### tasks
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| house_id | uuid FK → houses | isolamento multi-tenant (RLS + realtime filter) |
| title / description | text | description nullable |
| points | int | |
| status | `task_status` | `PENDING` \| `IN_PROGRESS` \| `COMPLETED` \| `APPROVED` \| `NOT_DELIVERED` (penalidade de atraso) |
| assigned_to | uuid FK → profiles | nullable; `''` normalizado para nul em `actions/tasks.ts` |
| created_by | uuid FK → profiles | |
| completed_by / completed_at | uuid / timestamptz | nullable |
| due_date | timestamptz | SLA (`src/utils/task-sla.ts`); **sempre gravado com fuso** — o cliente envia o instante ISO via `datetimeLocalToIso` e o servidor (`normalizeDueDate`) rejeita string naive (seria lida como UTC e deslocaria o prazo) |
| image_url | text | URL do **anexo** da tarefa (bucket `casasync-media`, pasta `tasks/`). Também guarda a imagem de tarefas antigas (sem `attachment_type`) |
| attachment_name | text | nullable; nome original do arquivo, só para exibição. **Aguardando aplicação** (`docs/sql/task_attachment.sql`) |
| attachment_type | text | nullable; MIME do anexo, na lista fechada de `src/utils/task-attachment.ts` (`image/*`, `video/*`, `application/pdf`, `text/html`) **ou `text/url`, que é um link da web** (não é arquivo: a URL vai como está em `image_url` e o link abre em nova aba). null = tarefa antiga, tratada como imagem inline. **Aguardando aplicação** |
| extension_requested | bool | pedido de adiamento |
| extension_reason | text | justificativa obrigatória |
| extension_count | int | default 0; quantos adiamentos a tarefa já recebeu (soma na aprovação); `>= 0` |
| decay_started_at | timestamptz | nullable; ponto de partida do relógio do **decaimento** (criação ou última edição; null em tarefas antigas → fallback `created_at`). **Aplicado no Supabase** (SQL no topo do `PROJECT_STATUS.md`) |
| created_at / updated_at | timestamptz | |

### rewards
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| house_id | uuid FK → houses | |
| active | bool | `true` (default) = ativa; `false` = desativada pelo ADMIN (indisponível, nunca excluída; guard em `requestRedemption`) |
| title / description | text | |
| points_cost | int | originalmente `cost` → renomeada; 0 em recompensas de empréstimo |
| emoji | text | |
| image_url | text | |
| type | text | nullable; `'loan'` = recompensa de empréstimo (SQL em `docs/sql/reward_loans.sql`) |
| loan_amount | int | nullable; valor creditado no empréstimo |
| loan_installment | int | nullable; parcela amortizada por tarefa aprovada |
| loan_interest | int | nullable; juros do empréstimo (dívida total = `loan_amount + loan_interest`) |
| created_by | uuid FK → profiles | |
| created_at / updated_at | timestamptz | |

### reward_redemptions
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| house_id | uuid FK → houses | |
| reward_id | uuid FK → rewards | |
| profile_id | uuid FK → profiles | |
| status | `redemption_status` | `PENDING` \| `APPROVED` \| `REJECTED` |
| approved_by | uuid | nullable |
| points_cost | int | snapshot do custo no resgate |
| loan_amount / loan_installment / loan_interest | int | nullable; snapshot dos termos do empréstimo no pedido (SQL em `docs/sql/reward_redemption_loan_snapshot.sql`); aprovação usa o snapshot |
| resolved_at | timestamptz | |
| created_at / updated_at | timestamptz | |

### reward_suggestions
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| house_id | uuid FK → houses | |
| profile_id | uuid FK → profiles | dependente que sugeriu |
| title / description | text | |
| points_cost | int | nullable (`?? 5` ao aprovar) |
| image_url | text | |
| status | text | `PENDING` \| `APPROVED` \| `REJECTED` |
| created_at / updated_at | timestamptz | |

### dependent_loans
Controle do empréstimo de pontos **por dependente** (SQL em `docs/sql/reward_loans.sql`).
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| dependent_id | uuid FK → profiles | dono da dívida |
| reward_id | uuid FK → rewards | recompensa de empréstimo que originou |
| initial_amount | int | dívida inicial total (valor + juros) |
| remaining_amount | int | restante até quitar |
| installment_amount | int | parcela por tarefa aprovada (congelada na aprovação) |
| status | text | `active` \| `paid` (unique parcial: 1 `active` por dependente) |
| created_at / updated_at | timestamptz | |

### notifications
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| house_id | uuid FK → houses | isolamento multi-tenant (realtime filter) |
| recipient_id | uuid FK → profiles | quem recebe (indexado junto de `read_at`) |
| actor_id | uuid FK → profiles | nullable; quem gerou a ação |
| type | text | valores definidos em `NotificationType` (`src/types/notifications.ts`); **sem CHECK no banco** |
| title | text | resumo curto |
| body | text | mensagem legível |
| link | text | nullable; deep link (`/tasks`, `/rewards`) |
| image_url | text | nullable; imagem opcional (usada na mensagem rápida `QUICK_MESSAGE`) |
| message_id | uuid | nullable; agrupa as cópias de um mesmo envio de mensagem rápida (indexado) |
| read_at | timestamptz | nullable; `null` = não lida |
| created_at | timestamptz | |

Notificações são registradas **best-effort** pelas actions (falha não derruba o fluxo
principal). Destinatário = "o outro lado" da ação (dependente para ações do ADMIN;
todos os ADMINs membros para ações do dependente). O delete é do próprio usuário e
as **lidas são apagadas após 5 dias** por limpeza lazy (`getMyNotifications`), sem
pg_cron.

### house_settings
| coluna | tipo | notas |
|---|---|---|
| house_id | uuid FK → houses (PK) | casa dona da configuração; `on delete cascade` |
| key | text (PK) | `reward_pricing` \| `quick_message` \| `task_sla` \| `extension_rules` \| `notification_retention` \| `notification_mute` \| `task_decay` \| `task_rules` \| `house_timezone` (`HouseSettingsKey` em `src/utils/settings.ts`) |
| value | jsonb | objeto de configuração; campos ausentes caem no default via `mergeSettings` |
| updated_by | uuid FK → profiles | nullable; ADMIN que salvou por último |
| updated_at | timestamptz | default `now()` |

Configuração por casa, escrita **exclusivamente** pela Server Action `updateHouseSettings`
(`src/actions/settings.ts`, service role + autorização ADMIN por membresia) e lida pelos
getters cached em `src/utils/house-settings.ts` (sem Realtime: a propagação usa
`router.refresh()` pós-ação). Sem linha = defaults (`DEFAULT_REWARD_PRICING` /
`DEFAULT_QUICK_MESSAGE` / `DEFAULT_TASK_SLA` / `DEFAULT_EXTENSION_RULES` /
`DEFAULT_NOTIFICATION_RETENTION` / `DEFAULT_NOTIFICATION_MUTE` / `DEFAULT_TASK_DECAY` /
`DEFAULT_TASK_RULES` / `DEFAULT_HOUSE_TIMEZONE_SETTINGS`). **Sem publication Realtime.**

Chaves e efeitos:
- `reward_pricing`: `enabled`, `noIncreaseMax`, `midMax`, `midRate`, `highRate`, `minBump` — encarecimento automático em `approveRedemption` (`nextRewardCost`). Defaults: ≤25 não encarece; 26–200 +3%; >200 +2%; piso +1 pt. Também guarda `loanMinInterestRate` (juros mínimo do empréstimo em %, default 20, piso 5) e `loanEnabled` (default true; desligado inativa recompensas `loan`, rejeita pedidos pendentes e bloqueia criar/editar/resgatar; empréstimo ativo continua amortizando).
- `quick_message`: `maxChars` (100), `maxImageMb` (5), `capacity` (2, limite de envio), `readRetentionDays` (5, **retenção por tempo**: assim que ao menos um admin lê, apaga o grupo inteiro após X dias; mensagens nunca lidas ficam armazenadas; regra antiga "2 lidas → apaga a mais antiga" removida).
- `task_sla`: `defaultDueDays` (1, prazo "agora + N dias" no form/restauro) e `dueSoonHours` (4, chip "Prazo próximo" quando faltam menos de N horas para o prazo — limiar absoluto, independente da duração; 0 desliga).
- `extension_rules`: `dayOptions` ([1,3], botões "Aprovar (+N dias)"; `resolveTaskExtension` rejeita dias fora da lista) e `maxExtensions` (0, ilimitado — quantas vezes a **mesma tarefa** pode ser adiada; checado no pedido do dependente e somado em `tasks.extension_count` **na aprovação**, então recusar não gasta; ver **ADR-0022**).
- `notification_retention`: `readRetentionDays` (5, lidas comuns apagadas por casa da notificação, excluindo `QUICK_MESSAGE`).
- `notification_mute`: `tasks`, `rewards`, `achievements` (false) — silenciar **categorias** de notificação. `QUICK_MESSAGE` e `PENALTY` **não têm toggle** (decisão de produto, garantida por construção: `notificationCategory()` devolve `null` e `isNotificationMuted` falha em favor de notificar). Guarda no gargalo único (`notifyUser`/`notifyHouse`): categoria silenciada não grava linha nem dispara push, e **não apaga histórico**. Default: tudo ligado (nada muda para casa existente).
- `task_rules`: `maxPointsPerTask` (0, sem teto) e `maxActiveTasks` (0, ilimitado) — rede de segurança validada **no servidor** em `createTask`/`updateTask` (`checkPointsCap` e `checkActiveTaskLimit`; conta `PENDING`/`IN_PROGRESS`/`NOT_DELIVERED`, `ON_HOLD` **não** conta). O limite de ativas também vale nas transições que devolvem a tarefa ao dependente (`restoreTask`, reativação de `setTaskOnHold`, `rejectCompletedTask` — `checkReopenTaskLimit`), já que todas aumentam a lista dele.
- `task_decay`: `enabled` (true), `periodHours` (24), `pointsPerPeriod` (1) — decaimento de pontos de tarefas. A cada `periodHours` completas desde o **ponto de partida do relógio** — `tasks.decay_started_at` (criação ou última edição; fallback `created_at`) — a tarefa perde `pointsPerPeriod` (janela capada no `due_date` — após o vencimento a perda não cresce —, piso 0); `tasks.points` é a base intocada e o valor corrente é calculado por `getTaskCurrentPoints` (`src/utils/task-decay.ts`), usado no crédito da aprovação e no débito de `NOT_DELIVERED`. Adiamentos não reiniciam o relógio; `restoreTask` reinicia (ver topo do `PROJECT_STATUS.md`).
- `house_timezone`: `timezone` (`America/Recife`) — nome IANA do fuso da casa. Afeta **dois** lugares: o agendamento dos comunicados (`repeat_time` é hora de parede **dela**) e o dia-contagem da Streak (`registerLoginDay`). Calculado por `Intl` em `src/utils/timezone.ts` (DST-aware); validado pelo próprio `Intl` (`isValidTimeZone`) e o getter cai no default se a linha trouxer um nome que o runtime não reconhece. Não afeta o prazo das tarefas (que é horário do dispositivo). Ver **ADR-0021**.

### achievements
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | default `gen_random_uuid()` |
| house_id | uuid FK → houses | isolamento por casa; `on delete cascade` |
| title | text | ≤100 chars |
| description | text | nullable |
| icon | text | slug de `ACHIEVEMENT_ICONS`; substituído por `image_url` quando presente |
| image_url | text | pasta `achievements/` no bucket; substitui o ícone nos cards |
| metric_type | text | união de 8 em `AchievementMetricType` (`src/utils/achievements.ts`): `TASKS_APPROVED` \| `TASKS_REJECTED` \| `REWARDS_CLAIMED` \| `CUSTOM_REWARDS_APPROVED` \| `APP_LOGIN_DAYS` \| `STREAK_LOGIN_DAYS` \| `EARNED_POINTS` \| `MANUAL`. `COMPLETED_TASKS` foi migrada p/ `TASKS_APPROVED` |
| reward_points | int | base da recompensa por nível |
| target_count | int | objetivo por ciclo (default 1) |
| is_repeatable | bool | repetível sobe de nível até o cap; única resgata só no nível 1 |
| is_secret | bool | card oculto "Conquista secreta" até desbloquear |
| max_level | int | cap p/ repetíveis (1–1000, default 10; server clampa p/ 1 em únicas) |
| level_multiplier | numeric | default 1; recompensa do nível N = `(reward_points + N) × mult` |
| created_by | uuid FK → profiles | `on delete set null` |
| created_at / updated_at | timestamptz | |

RLS: SELECT por membro (policy `achievements_select_members`); na publication Realtime. Escritas via service role (escopo da sessão).

### dependent_achievements
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| house_id | uuid FK → houses | |
| achievement_id | uuid FK → achievements | `on delete cascade` (excluir conquista apaga o progresso) |
| profile_id | uuid FK → profiles | dependente |
| level | int | default 1; sobe a cada resgate de repetível |
| current_progress | int | default 0; derivado das estatísticas (não capado no banco — a UI capa a barra) |
| unlocked_at | timestamptz | nullable; `null` = não desbloqueada |
| created_at / updated_at | timestamptz | |

Uma linha por (conquista, dependente). RLS: SELECT por membro (policy `dependent_achievements_select_members`); na publication Realtime (superfície de UI do progresso). Escritas via service role.

### dependent_stats
| coluna | tipo | notas |
|---|---|---|
| profile_id | uuid PK FK → profiles | `on delete cascade` |
| house_id | uuid FK → houses | `on delete cascade` |
| tasks_approved_count | int | default 0 |
| tasks_rejected_count | int | default 0 |
| rewards_claimed_count | int | default 0 |
| custom_rewards_approved_count | int | default 0 |
| app_login_days_count | int | default 0 |
| streak_login_days | int | default 0 |
| last_login_day | date | idempotência do login diário no **fuso da casa** (`house_timezone`) |
| updated_at | timestamptz | |

Uma linha por dependente+casa; contadores iniciados em **0** (sem backfill). Os contadores alimentam o progresso das métricas (exceto `EARNED_POINTS`/`MANUAL`); mapa métrica→coluna em `src/utils/dependent-stats.ts`. **RLS sem policies de cliente** (leituras/escritas service-role) e **fora da publication Realtime** (a UI segue por `dependent_achievements`).

### comunicados
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | default `gen_random_uuid()` |
| house_id | uuid FK → houses | `on delete cascade` |
| created_by | uuid FK → profiles | `on delete set null` |
| title | text | 1–120 chars |
| description | text | 1–500 chars |
| published | bool | default `false` (rascunho invisível ao dependente); `true` dispara a 1ª exibição |
| repeats_total | int | 1–100; quantas confirmações por dependente |
| repeat_interval_days | int | 0–365; período entre repetições (0 = sem período fixo) |
| repeat_weekdays | int[] | default `{0,1,2,3,4,5,6}` (Dom..Sáb); vazio = todos |
| repeat_time | time | default `08:00:00`; relógio de parede no **fuso da casa** (`house_timezone`) |
| created_at / updated_at | timestamptz | |

RLS: policy de SELECT por membro e inclusion na publication Realtime são **inofensivas** (o overlay do dependente não assina `comunicados` — o módulo é sem tempo real; só o `comunicados-admin.tsx` assina). Escritas e leituras via service role (escopo da sessão). **Schema já aplicado no banco** — ver `docs/sql/comunicados.sql` e seção "Comunicados" do `PROJECT_STATUS.md`.

### comunicado_deliveries
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| comunicado_id | uuid FK → comunicados | `on delete cascade` (excluir o comunicado apaga as confirmações) |
| profile_id | uuid FK → profiles | dependente |
| house_id | uuid FK → houses | |
| delivered_count | int | default 0; `>= 0`; nunca passa de `comunicados.repeats_total` (guard server) |
| last_confirmed_at | timestamptz | agenda a próxima ocorrência da repetição |
| created_at / updated_at | timestamptz | |

Uma linha por (comunicado, dependente) — `UNIQUE (comunicado_id, profile_id)`. Sem policies client e **fora** da publication Realtime (leituras/escritas service-role; a UI de total de confirmações do ADMIN entra via `router.refresh()`).

### chest_items
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | default `gen_random_uuid()` |
| house_id | uuid FK → houses | `on delete cascade`; o item é **da casa** (ADR-0024) |
| title | text | obrigatório, 1–100 chars com `btrim`; **pode repetir** (sem índice único) |
| file_url | text | obrigatório; **arquivo**: URL pública no bucket `casasync-media`, pasta `chest/` (validado na action). **link**: endereço `http`/`https` da web, como está |
| file_name | text | nome **original** do arquivo, só para exibição (≤120, sem caractere de controle); **`null` quando é link** |
| file_type | text | MIME resolvido (upload ou extensão); `text/html` faz o app servir pela rota própria; **`text/url` = link da web** (não é arquivo, não vai para o bucket) |
| created_by | uuid FK → profiles | `on delete set null` |
| created_at / updated_at | timestamptz | listagem por `created_at desc` |

Acervo de arquivos do baú (imagem, vídeo, PDF, HTML — **os mesmos tipos e o mesmo teto de 5 MB do anexo da tarefa**). Sem pontos, sem resgate e **sem notificação**: é consulta, não evento. RLS: policy de **SELECT por membro** (`chest_items_select_members`) e **na publication Realtime** — o baú é catálogo, então item novo/edição/exclusão chegam sem F5. Escritas **sempre** por service-role a partir das Server Actions (não há policy de escrita). Schema em `docs/sql/chest_items.sql` — **a aplicar no Supabase antes do deploy**.

### dependent_punishments
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | default `gen_random_uuid()` |
| house_id | uuid FK → houses | `on delete cascade` |
| profile_id | uuid FK → profiles | `on delete cascade`; **`UNIQUE (profile_id)`** — um castigo ativo por dependente |
| description | text | **opcional** (nula = castigo sem texto); check 1–500 chars com `btrim` |
| duration_days | int | **opcional**; check 1–365; `null` = castigo **sem prazo** (só o ADMIN remove) |
| expires_at | timestamptz | derivado de `duration_days` pela action (`now + N dias`); `null` quando não há duração |
| created_by | uuid FK → profiles | `on delete set null` (ADMIN que aplicou) |
| created_at / updated_at | timestamptz | |

Castigo é **só um indicador** (ADR-0020): não altera pontos, tarefas, recompensas ou conquistas. Aplicar de novo **substitui** (`upsert` em `profile_id`). Expiração é avaliada **na leitura** (`isPunishmentActive`) e a linha vencida é apagada por limpeza lazy — sem cron. RLS **sem policies** (service-role, escopo derivado da sessão) e **fora** da publication Realtime: o dependente vê o ícone de triângulo no render server-side das 4 telas, sem tempo real. Schema em `docs/sql/dependent_punishments.sql`.

## Enums
- `user_role` = `ADMIN` \| `DEPENDENT`
- `member_role` = `ADMIN` \| `DEPENDENT`
- `task_status` = `PENDING` \| `IN_PROGRESS` \| `COMPLETED` \| `APPROVED` \| `NOT_DELIVERED`
- `redemption_status` = `PENDING` \| `APPROVED` \| `REJECTED`

Valores em caixa alta (regra de negócio). `NOT_DELIVERED` foi adicionado ao enum
existente (`alter type public.task_status add value 'NOT_DELIVERED';`) — **já
aplicado** no Supabase.

## Fora do snap dos types (não verificável no código)
- **Storage:** bucket público `casasync-media` com pastas avatars/houses/rewards/tasks/suggestions/messages. Leituras públicas + insert para `authenticated` no bucket (policies `casasync_media_select_public` / `casasync_media_insert_authenticated` — criadas com o bucket, que **não existia** e causava `Bucket not found` em uploads. Ver `PROJECT_STATUS.md`).
- **RLS:** cada tabela isola por `house_id`/owner; dependentes só leem as próprias linhas. O app faz as **leituras cross-role** (casas/membros/atribuições e tarefas/recompensas) via **service-role** com escopo derivado da sessão (ver ADR-0006), então a RLS é exigida principalmente pelo **Realtime** (o browser não usa service role) e por leituras via cliente autenticado. Policies úteis: SELECT em `houses` e `house_members` para quem é membro `ADMIN` da mesma casa (SQL em `PROJECT_STATUS.md`); SELECT em `notifications` para `recipient_id = auth.uid()` (necessária ao Realtime do sino); SELECT em `house_settings` para membros da mesma casa (SQL em `PROJECT_STATUS.md` — settings são lidas pelo app via service role, a policy atende leituras futuras via cliente autenticado); SELECT em `achievements`/`dependent_achievements` para membros da mesma casa (SQL em `PROJECT_STATUS.md`); SELECT em `comunicados` para membros da mesma casa (`docs/sql/comunicados.sql` — necessária ao Realtime do overlay/listagem dos ADMINs).
- **Realtime:** tabelas precisam estar na publication `supabase_realtime` (houses, house_members, profiles, tasks, rewards, reward_redemptions, reward_suggestions, notifications, **achievements, dependent_achievements, comunicados**) — sem isso, os listeners em `src/hooks/use-postgres-changes.ts` não recebem eventos. **`dependent_stats` e `comunicado_deliveries` ficam FORA da publication** (entrega do overlay/comunicados deriva do servidor; a lista do ADMIN acompanha por `router.refresh()`). Além disso, o hook chama `getSession()` + `realtime.setAuth(access_token)` antes de assinar: com sessão restaurada de cookies o socket conectava como `anon` e o RLS descartava os eventos em silêncio.