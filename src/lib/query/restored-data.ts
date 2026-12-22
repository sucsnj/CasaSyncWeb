/** Instante em que esta sessão do app começou (page load / abertura). */
export const APP_SESSION_STARTED_AT = Date.now()

type RestoredDataInput = {
  dataUpdatedAt: number
  isFetching: boolean
  isPaused?: boolean
}

/**
 * Segura a renderização de dados restaurados do IndexedDB (gravados numa sessão
 * anterior) enquanto a revalidação em background está em andamento.
 *
 * Sem isso, ao abrir o app a tela mostra o cache antigo por alguns segundos e
 * depois troca para o dado novo (a "piscada"). Com o gate, a tela fica no
 * skeleton até a primeira resposta.
 *
 * Casos em que LIBERA o cache (melhor mostrar algo do que travar):
 * - offline/fetch pausado (`isPaused`);
 * - sem atualização em andamento (`isFetching` falso, inclusive quando a
 *   revalidação falhou);
 * - dado já atualizado nesta sessão (`dataUpdatedAt` >= início da sessão).
 */
export function shouldHoldRestoredData(
  input: RestoredDataInput,
  sessionStartedAt: number = APP_SESSION_STARTED_AT
): boolean {
  if (!input.dataUpdatedAt) return false
  if (!input.isFetching || input.isPaused) return false
  return input.dataUpdatedAt < sessionStartedAt
}
