import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import type { Database } from '@/types/database'

const PUBLIC_PATHS = ['/login', '/register', '/auth']

/**
 * Rotas acessíveis **sem sessão**, sem redirecionar quem já está logado:
 * a tela de aviso do anexo HTML e as rotas que servem os bytes. A aba nova pode
 * não compartilhar a sessão do app (ex.: navegador externo aberto pelo Android),
 * e a página do anexo não deve pedir senha (ADR-0025). O id do anexo (UUID) é a
 * capacidade de acesso; o conteúdo roda em origem opaca.
 */
const SESSIONLESS_PATHS = ['/open-attachment', '/api/task-attachment', '/api/chest-item']

function matchesPath(pathname: string, paths: string[]): boolean {
  return paths.some((path) => pathname === path || pathname.startsWith(`${path}/`))
}

function isPublicPath(pathname: string): boolean {
  return matchesPath(pathname, PUBLIC_PATHS)
}

function dashboardForRole(role: Database['public']['Enums']['user_role'] | undefined): string | null {
  if (role === 'ADMIN') return '/dashboard/admin'
  if (role === 'DEPENDENT') return '/dashboard/dependent'
  return null
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // IMPORTANT: Avoid writing any logic between createServerClient and
  // supabase.auth.getUser(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out and insecure.

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const pathname = request.nextUrl.pathname

  // Nenhum usuário autenticado: apenas rotas públicas/sem sessão são permitidas.
  if (!user) {
    if (isPublicPath(pathname) || matchesPath(pathname, SESSIONLESS_PATHS)) {
      return supabaseResponse
    }

    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('redirectedFrom', pathname)
    return NextResponse.redirect(url)
  }

  // A role do usuário SÓ é necessária para DECIDIR um redirecionamento: a raiz,
  // as rotas públicas e a proteção das rotas de dashboard por role. Em qualquer
  // outra rota ela seria buscada e jogada fora — e esse SELECT custa um
  // round-trip ao banco em TODA requisição que passa pelo proxy, inclusive as
  // que não redirecionam nada: os GETs RSC da navegação client-side, os
  // prefetch dos itens da nav e os POST das Server Actions.
  //
  // Não é um atalho de autorização: as 4 decisões abaixo só acontecem quando
  // `needsRole` é verdadeiro, e nesse caso a role é lida exatamente como antes.
  const needsRole =
    pathname === '/' ||
    isPublicPath(pathname) ||
    pathname.startsWith('/dashboard/admin') ||
    pathname.startsWith('/dashboard/dependent')

  let role: Database['public']['Enums']['user_role'] | undefined
  if (needsRole) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('user_role')
      .eq('id', user.id)
      .maybeSingle()

    role = profile?.user_role
  }

  const dashboard = dashboardForRole(role)

  // Página inicial: encaminha para o dashboard da role.
  if (pathname === '/') {
    if (dashboard) {
      return NextResponse.redirect(new URL(dashboard, request.url))
    }
    return supabaseResponse
  }

  // Rotas públicas: usuário já autenticado vai direto para o dashboard.
  if (isPublicPath(pathname)) {
    if (dashboard) {
      return NextResponse.redirect(new URL(dashboard, request.url))
    }
    return supabaseResponse
  }

  // Proteção das rotas de dashboard por role.
  if (pathname.startsWith('/dashboard/admin') && role !== 'ADMIN') {
    if (dashboard) {
      return NextResponse.redirect(new URL(dashboard, request.url))
    }
    return NextResponse.redirect(new URL('/login', request.url))
  }

  if (pathname.startsWith('/dashboard/dependent') && role !== 'DEPENDENT') {
    if (dashboard) {
      return NextResponse.redirect(new URL(dashboard, request.url))
    }
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // IMPORTANT: You *must* return the supabaseResponse object as it is. If
  // you're creating a new response object with NextResponse.next() make sure
  // to:
  // 1. Pass the request in it, like so: NextResponse.next({ request })
  // 2. Copy over the cookies, like so: supabaseResponse.cookies.getAll()
  // otherwise the newly created response object won't have the correct cookies.

  return supabaseResponse
}