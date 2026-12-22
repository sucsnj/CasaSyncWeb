'use client'

import { useMemo, useState } from 'react'
import { SortSelect } from '@/components/ui/sort-select'
import { sortBy } from '@/utils/sort'
import { usePersistedSort } from '@/hooks/use-persisted-sort'
import { Package, Search } from 'lucide-react'
import { TaskAttachmentView } from '@/components/tasks/task-attachment-view'
import { CardColumns } from '@/components/ui/card-columns'
import { ClearableInput } from '@/components/ui/clearable-input'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { usePostgresChanges } from '@/hooks/use-postgres-changes'
import {
  useChestDependentBundle,
  useInvalidateChest,
} from '@/hooks/queries/use-chest'
import { PageSkeleton } from '@/components/ui/page-skeleton'
import { shouldHoldRestoredData } from '@/lib/query/restored-data'
import { QueryError } from '@/components/session/query-error'
import type { ChestItemView } from './chest-types'
import { CountBadge } from '@/components/ui/count-badge'

/**
 * Tela do DEPENDENTE no baú: **só consulta e abertura** — sem edição, sem
 * pontos, sem notificação (ADR-0024).
 *
 * A apresentação do arquivo é a **mesma da tarefa**, reusando o componente:
 * miniatura para imagem, chip para os demais, tudo abrindo em nova aba. A única
 * diferença é `hideFileName`, como no cartão de tarefa do dependente: uma página
 * HTML mostra só o rótulo "Página", não "aula-3.html".
 *
 * A busca é por título, em memória (`useMemo`) — o acervo já está no estado da
 * tela, então uma consulta por tecla só somaria latência. Mesmo critério das
 * buscas de recompensas.
 */
const EMPTY_ITEMS: ChestItemView[] = []

export function ChestDependent({
  houseId,
}: {
  /** Casa do dependente — é o filtro do Realtime e do cache. */
  houseId: string
}) {
  const invalidateChest = useInvalidateChest()
  const {
    data,
    isPending: bundlePending,
    refetch,
    dataUpdatedAt,
    isFetching,
    isPaused,
  } = useChestDependentBundle(houseId)
  const items = data?.items ?? EMPTY_ITEMS
  const attachmentsAllowed = data?.attachmentsAllowed ?? true
  const [search, setSearch] = useState('')
  const [sort, setSort] = usePersistedSort('sort:chest-dependent', 'created:desc')

  // Realtime: o baú é catálogo — invalida o bundle na mudança.
  usePostgresChanges<ChestItemView>({
    table: 'chest_items',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => invalidateChest(houseId),
    onDelete: () => invalidateChest(houseId),
  })

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    if (!term) return items
    return items.filter((item) =>
      item.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(term)
    )
  }, [items, search])

  const sortedItems = useMemo(() => {
    const [key, direction] = sort.split(':')
    const getter = (item: (typeof items)[number]) => {
      switch (key) {
        case 'title':
          return item.title
        case 'created':
        default:
          return item.created_at
      }
    }
    return sortBy(filtered, getter, direction === 'desc' ? 'desc' : 'asc')
  }, [filtered, sort])

  // Cache persistido de outra sessão fica segurado até a revalidação chegar
  // (evita a "piscada" de dado antigo ao abrir o app); offline mostra o cache.
  if (
    (bundlePending && !data) ||
    shouldHoldRestoredData({ dataUpdatedAt, isFetching, isPaused })
  ) {
    return <PageSkeleton cards={3} />
  }
  if (!data) return <QueryError onRetry={() => void refetch()} />

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-heading text-lg font-semibold text-slate-800">
          <Package className="size-5 text-amber-600" />
          Baú da casa
          <CountBadge count={items.length} />
        </h2>
      </div>

       <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
         <div className="relative flex-1">
           <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
           <ClearableInput
             type="search"
             value={search}
             onChange={(event) => setSearch(event.target.value)}
             onClear={() => setSearch('')}
             placeholder="Buscar pelo título..."
             aria-label="Buscar item do baú pelo título"
             className="pl-10"
           />
         </div>
         <SortSelect
           value={sort}
           onChange={setSort}
           options={[
             { value: 'created:desc', label: 'Mais recentes' },
             { value: 'created:asc', label: 'Mais antigas' },
             { value: 'title:asc', label: 'Título (A-Z)' },
             { value: 'title:desc', label: 'Título (Z-A)' },
           ]}
         />
       </div>

      {items.length === 0 ? (
        <EmptyState
          icon={Package}
          accent="bg-amber-100 text-amber-600"
          title="O baú está vazio"
          message="Seu tutor ainda não deixou nenhum arquivo aqui. Quando colocar, ele aparece nesta tela."
        />
      ) : sortedItems.length === 0 ? (
        <p
          className="rounded-xl bg-slate-100 px-3 py-6 text-center text-sm text-slate-500"
          role="status"
        >
          Nenhum item encontrado para &quot;{search.trim()}&quot;.
        </p>
      ) : (
        <CardColumns className="gap-x-3 sm:columns-2 xl:columns-3 [&>*]:mb-3">
          {sortedItems.map((item) => (
            <Card key={item.id}>
              <CardContent className="flex flex-col gap-3 py-4">
                <p className="text-base font-bold text-slate-900">{item.title}</p>
                <TaskAttachmentView
                  url={item.file_url}
                  name={item.file_name}
                  type={item.file_type}
                  // O HTML passa pelo aviso antes de abrir (ADR-0025): o
                  // arquivo é servido em origem opaca, então não dá pra roubar
                  // a conta — mas ele pode exibir qualquer coisa, e o aviso
                  // separa "material do tutor" de "tela falsa" na cabeça de quem
                  // é criança. Imagem/vídeo/PDF seguem diretos pela URL.
                  htmlHref={`/open-attachment?kind=chest&id=${item.id}`}
                  hideFileName
                  // Com os anexos do baú desligados o item continua listado
                  // (o acervo não some) mas o arquivo não abre — ADR-0026.
                  blocked={!attachmentsAllowed}
                />
              </CardContent>
            </Card>
          ))}
        </CardColumns>
      )}
    </div>
  )
}