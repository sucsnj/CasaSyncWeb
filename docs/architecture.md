# Arquitetura e Supabase — CasaSync Web

## Fluxo de Requisição & Render
- **Proxy (`src/proxy.ts`):** Substitui middleware no Next 16 (chama `updateSession` em `middleware.ts`). Trata redirecionamentos por papel (`user_role`).
- **Optimization:** A role é consultada no DB **apenas** quando um redirecionamento for necessário (evita round-trip desnecessário em RSC/prefetch/POSTs).
- **Páginas do grupo `(app)` são shells leves:** `page.tsx` de `/tasks`, `/rewards`, `/achievements` e `/chest` não faz mais `await` de dados; renderiza um screen client (`src/components/screens/*`). O shell `(app)/layout.tsx` monta `AppSessionProvider` (`src/components/session/app-session.tsx`) com `{ userId, role, houseId, houseName }` lidos uma única vez na sessão — as telas montam o `useQuery` na hora, sem round-trip extra de RSC. As rotas renderizam a partir do cache (IndexedDB); `PageSkeleton` só na 1ª visita (`isPending && !data`) e `QueryError` com retry em falha. Os `loading.tsx` desses segmentos foram removidos.
- **Bundles = unidade de invalidação:** as actions `list*(houseId)` (`src/actions/*-reads.ts`) retornam o bundle completo (ex.: tasks + chestItems + settings de prazo/decaimento/anexos), validado por `assertHouseAccess` (`src/utils/tenant-scope.ts`) — escopo sempre derivado da sessão.
- **Server Components (RSC):** Buscam dados via `src/utils/house.ts` + `createClient()`.
- **Server Actions (`src/actions/*.ts`):** Todas as escritas (`'use server'`) retornam `ActionResult` (`{ ok, error?, data? }`). `revalidatePath` fica **só para rotas RSC** (`/dashboard/*` e `/open-attachment`); as rotas do grupo `(app)` são shells estáticos no cliente e seu dado é invalidado no client (`invalidateQueries`/`setQueryData`). `HOUSE_CONTEXT_ROUTES` (`src/actions/houses.ts`) contém apenas as rotas RSC de contexto.
- **Decisões de cache e validação:** veja também ADR-0029 (TanStack Query cache cliente persistido por tenant — incluindo critérios de adoção/não adoção de Cache Components).
- **Offline:** `src/components/ui/offline-banner.tsx` aviso fixo no rodapé; estado decidido por `@capacitor/network` no nativo (`networkStatusChange` + `getStatus`) e pelos eventos `online`/`offline` na web — nunca pelo `navigator.onLine` no WebView, que respondia `false` mesmo com rede. Offline prolongado é servido pelo cache persistido (stale `~60s`, refetch no foco/reconexão via `refetchOnWindowFocus`/`refetchOnReconnect`).
- **Modais (`src/components/ui/modal.tsx`):** Portal no `body` (`z-[100]`), trava scroll, prende foco e fecha no Esc.

## Supabase & Clientes
- **Clientes (`src/utils/supabase/`):**
  - `server.ts`: Para RSC / Server Actions.
  - `client.ts`: Para Client Components no browser.
  - `admin.ts`: Service Role (`createAdminClient`). **Server-only**, nunca importar em Client Component.
- **Autorização:** Derivada **sempre** da sessão. `createAdminClient` usado apenas para escritas fora do RLS (criação de users, ajuste de pontos) ou leituras cross-role com escopo estrito da sessão.
- **Autenticação:** E-mails sintéticos (`${username}@admin.casasync` / `${username}@dependente.casasync`). Dependente nunca se cadastra sozinho.
- **Controle de Casa:** Baseado em membresia (`house_members.role = 'ADMIN'`), não em `owner_id`.

## Realtime & Fuso Horário
- **Realtime:** Hook `use-postgres-changes.ts` (o antigo `use-profile-points.ts` foi removido). Exige `getSession()` + `realtime.setAuth(access_token)` **antes** de assinar (evita falha silenciosa de RLS). Desde a Fase 2, o Realtime **invalida as chaves do query cache** (`@tanstack/react-query` + IndexedDB via `idb-keyval`, persistência em `src/lib/query/persist.ts`, chaves namespaced em `src/lib/query/keys.ts`) ou patcha o cache direto — o `router.refresh()` só permanece em casos pontuais (ex.: dashboard RSC).
- **Bridge no shell (`house-realtime-bridge.tsx`):** as assinaturas de dados vivem também no `AppShell` (sempre montado). Cada evento **patcha o bundle na hora** quando há helper (tarefas, itens do baú, recompensas, resgates, pontos) e, via `realtime-invalidation.ts`, agenda a invalidação das chaves com `refetchType: 'all'` + debounce/cooldown como reconciliação — query inativa (rota fora da tela) é refeita em background, então voltar para a rota não mostra cache antigo. Ao montar e ao reconectar (`online`), o escopo inteiro é revalidado em background; um gate (`shouldHoldRestoredData`, `src/lib/query/restored-data.ts`) segura o cache restaurado de outra sessão até a primeira resposta chegar (evita a "piscada" na abertura do app) e libera o cache offline. As assinaturas das telas seguem por dupla segurança até a remoção futura (ver `PROJECT_STATUS.md`).
- **Datas & Fuso:** Prazos aceitam apenas strings ISO com fuso (`normalizeDueDate`). O cliente usa `datetimeLocalToIso`. Exibição sempre via `FormattedDateTime` para evitar hydration mismatch entre SSR e browser.

## Capacitor & Push Nativo
- **Empacotamento:** Capacitor aponta para a URL remota da Vercel (`server.url` em `capacitor.config.ts`); `webDir` é `out/` (placeholder).
- **Push híbrido:** `usePushNotifications` detecta `Capacitor.isNativePlatform()`:
  - Nativo: FCM via `@capacitor/push-notifications`, token salvo em `push_subscriptions` com `provider = 'FCM_NATIVE'`.
  - Web: Web Push (VAPID) existente.
- **Backend:** `push-service.ts` bifurca o envio por `provider`: Web Push (VAPID) e FCM (Firebase Admin HTTP v1).
- **Android:** permissões `INTERNET`, `POST_NOTIFICATIONS`, `VIBRATE`, `WAKE_LOCK`; `google-services.json` em `android/app/`; ícone de notificação `ic_stat_ic_notification` (vector drawable).

## Biometria & Login Rápido (Android)
- **Cofre (`src/utils/biometric-vault.ts`):** guarda **a senha por `userId`** num único JSON (`server: 'casasync:vault'`, `username: 'casasync-vault'`) no `@capgo/capacitor-native-biometric` (Android Keystore). O Android ignora `server` para isolar registros, por isso o mapa multi-conta num único registro.
- **Leitura:** `verifyIdentity()` → `getCredentials()` → `JSON.parse(password)` → `map[userId]`. `saveToken` faz merge no mapa; `deleteToken` remove só a chave (ou apaga o registro quando vazio). `NativeBiometric` é usado direto, nunca retornado de função `async`.
- **Login (`src/components/auth/login-form.tsx`):** o card biométrico lê a senha do cofre e chama a mesma Server Action `login(loginIdentifier, senha)`. Após login tradicional, a senha é salva no cofre (gate `isAvailable()`, timeout de 2000ms) e a conta recente é marcada com `biometricEnabled`.
- **Contas recentes (`src/utils/recent-accounts.ts`):** `@capacitor/preferences` (`casasync:recent-accounts`) com apenas metadados não sensíveis; o card mostra avatar do perfil com fallback para iniciais.
- **Logout (`src/components/auth/sign-out-button.tsx`):** `signOut()` padrão, pois o cofre não depende da sessão dos cookies.
- Detalhes, alternativas rejeitadas e histórico de refresh token: ADR-0030.