// LABS01-209 — o smoke: um fluxo de design, de ponta a ponta.
//
// Achado 3.6, metade "E2E". O Dia 5 cobriu as rotas (42 casos) e o banco (23
// asserções), e as duas famílias entram POR BAIXO: a rota é chamada com um
// `Request` montado à mão, o SQL roda direto no psql. Nada passa por cookie,
// middleware, `basePath`, redirect de login ou pela página pública de replay —
// que é onde a produção quebrou nas duas vezes.
//
// É a trilha de DESIGN, não a de código, porque o Dia 10 esconde a de código e
// o Dia 15 a remove: um smoke escrito sobre ela seria reescrito exatamente no
// dia mais arriscado do plano. De graça, este caminho cobre ponta a ponta a
// regra mais nova do produto — o `countGraph` no servidor e o portão de
// evidência da 030 —, que o Dia 5 testou pelas duas pontas sem nunca verificar
// que o cliente manda a cena que faz as duas se encontrarem.
//
// O diagrama não é desenhado pelo robô. Arrastar nós do @xyflow/react seria a
// parte mais frágil do dia e não é costura nenhuma: o smoke semeia o rascunho
// no `localStorage` com a MESMA chave que o produto usa
// (src/features/challenges/draft.ts), que é o caminho pelo qual todo aluno que
// volta a um desafio recupera o trabalho dele.

import { expect, test, type Page } from '@playwright/test'
import { authAdmin, isForbiddenHost, localStack, rest } from './local-stack'

const stack = localStack()

/** Tem de casar com e2e/stands/platform-auth.mjs. */
const EMAIL = 'smoke@e2e.local'
const PASSWORD = 'senha-do-smoke'

/** Três nós e duas arestas que resolvem: o piso da 030, com folga de uma. */
const DRAFT_GRAPH = {
  nodes: [
    { id: 'n-web', kind: 'client', label: 'Web', x: 0, y: 0 },
    { id: 'n-api', kind: 'service', label: 'API', x: 240, y: 0 },
    { id: 'n-db', kind: 'database', label: 'Postgres', x: 480, y: 0 },
  ],
  edges: [
    { id: 'e-1', source: 'n-web', target: 'n-api' },
    { id: 'e-2', source: 'n-api', target: 'n-db' },
  ],
}

type AuthUser = { id: string; email?: string }
type Challenge = { id: string; title: string }
type Session = {
  id: string
  status: string
  points: number | null
  challenge_id: string
}

let challenge: Challenge
let userId: string
let sessionId: string

async function deleteSmokeUser(): Promise<void> {
  // A listagem é pequena: a stack local nasce vazia a cada `db reset`.
  const page = await authAdmin<{ users: AuthUser[] }>(
    stack,
    'admin/users?page=1&per_page=200',
  )
  for (const user of page.users ?? []) {
    if (user.email?.toLowerCase() === EMAIL) {
      // `profiles` tem `on delete cascade`, então sessões, submissões e hints
      // do smoke anterior vão embora com ele.
      await authAdmin(stack, `admin/users/${user.id}`, { method: 'DELETE' })
    }
  }
}

test.beforeAll(async () => {
  await deleteSmokeUser()

  const rows = await rest<Challenge[]>(
    stack,
    'challenges?select=id,title&kind=eq.design&order=created_at.asc&limit=1',
  )
  expect(
    rows.length,
    'a stack local não tem desafio de design — rodou `supabase db reset`? ' +
      '(as migrations 003 e 009 semeiam a biblioteca)',
  ).toBe(1)
  challenge = rows[0]
})

/**
 * A trava que importa. `localStack()` já se recusa a apontar para fora, e isto
 * cobre o outro lado: se alguma variável de ambiente escapar e a página falar
 * com a produção, o teste reprova em vez de debitar hint de gente real.
 */
type Watch = { offenders: string[]; errors: string[]; apiErrors: string[] }

function watch(page: Page): Watch {
  const w: Watch = { offenders: [], errors: [], apiErrors: [] }
  page.on('request', (req) => {
    try {
      const { hostname } = new URL(req.url())
      if (isForbiddenHost(hostname)) {
        w.offenders.push(`${req.method()} ${hostname}`)
      }
    } catch {
      // url inválida não é problema deste teste
    }
  })
  // Erro de console não reprova por si — o produto loga coisas legítimas —,
  // mas entra na mensagem de falha. Sem isto, um erro de runtime no cliente
  // aparece como "a URL não mudou" e custa meia hora para achar.
  page.on('console', (msg) => {
    if (msg.type() === 'error') w.errors.push(msg.text().slice(0, 300))
  })
  page.on('pageerror', (err) => w.errors.push(`pageerror: ${String(err)}`))
  // Resposta de erro das nossas próprias rotas. Sem isto, "o texto não
  // apareceu" é tudo o que o relatório diz, e o 401/429 que explica fica
  // invisível.
  page.on('response', async (res) => {
    if (res.status() < 400) return
    const url = res.url()
    if (!url.includes('/api/')) return
    // O status entra na lista ANTES de tentar ler o corpo: `res.text()` é
    // assíncrono e já me fez ver "nenhuma rota com erro" num teste cujo 429
    // era a causa da falha.
    const line = `${res.status()} ${new URL(url).pathname}`
    w.apiErrors.push(line)
    try {
      const body = (await res.text()).slice(0, 200)
      const at = w.apiErrors.indexOf(line)
      if (at >= 0) w.apiErrors[at] = `${line} ${body}`
    } catch {
      // corpo indisponível não muda o diagnóstico
    }
  })
  return w
}

test('design: login, sessão, hint, submissão e replay', async ({
  page,
  context,
}) => {
  const w = watch(page)

  // O locale fica fixo para a copy não depender do Accept-Language da máquina;
  // `getLocale()` lê este cookie antes de olhar o header.
  await context.addCookies([
    {
      name: 'locale',
      value: 'pt',
      domain: 'localhost',
      path: '/',
    },
  ])

  await test.step('0. a raiz com barra final é normalizada pelo middleware', async () => {
    // `middleware.ts` responde 308 em `${BASE_PATH}/`. É uma das duas coisas
    // que o plano deu como exemplo de regressão invisível: se sair, o login
    // quebra em produção e nenhum teste unitário nota.
    await page.goto('')
    expect(page.url()).toBe('http://localhost:3000/socratic-dev')
  })

  await test.step('1. /design exige sessão e manda para o login', async () => {
    await page.goto(`design?id=${challenge.id}`)
    // RequireAuth leva para /login?next=/design. Passa pelo middleware e pelo
    // basePath: se `basePath` regredir, é aqui que aparece.
    await expect(page, `erros no cliente: ${w.errors.join(' | ')}`).toHaveURL(
      /\/socratic-dev\/login/,
    )
  })

  await test.step('2. login real pela ponte da plataforma', async () => {
    await page.locator('input[type="email"]').fill(EMAIL)
    await page.locator('input[type="password"]').fill(PASSWORD)
    await page.getByRole('button', { name: /Entrar|Sign in/ }).click()

    // Usuário novo não tem `preferred_level`, então o destino correto é o
    // onboarding — e chegar nele prova que o verifyOtp criou sessão e que o
    // cookie foi escrito.
    await expect(page).toHaveURL(/\/socratic-dev\/onboarding/, {
      timeout: 30_000,
    })

    const users = await authAdmin<{ users: AuthUser[] }>(
      stack,
      'admin/users?page=1&per_page=200',
    )
    const created = (users.users ?? []).find(
      (u) => u.email?.toLowerCase() === EMAIL,
    )
    expect(created, 'o login deveria ter criado o usuário no Supabase').toBeTruthy()
    userId = created!.id

    // E a sessão do navegador tem de ser a do projeto LOCAL. O nome do cookie
    // carrega a ref do projeto: em produção seria `sb-<ref do projeto>-...`.
    const cookies = await context.cookies()
    const authCookie = cookies.find((c) => /^sb-.*-auth-token/.test(c.name))
    expect(authCookie, 'nenhum cookie de sessão foi escrito').toBeTruthy()
    expect(authCookie!.name).toContain('127')
  })

  await test.step('3. abre o desafio de design e a sessão é criada', async () => {
    // O rascunho entra pela mesma porta que o produto usa para restaurar
    // trabalho (draft.ts), antes de qualquer navegação.
    await page.addInitScript(
      ([key, value]) => {
        window.localStorage.setItem(key, value)
      },
      [
        `socratic:draft:${challenge.id}`,
        JSON.stringify({
          work: DRAFT_GRAPH,
          messages: [],
          hintsUsed: 0,
          independence: 100,
          elapsed: 0,
        }),
      ],
    )

    await page.goto(`design?id=${challenge.id}`)
    // O título vem do banco pelo cliente do navegador — ou seja, isto também
    // é o grant de leitura da migration 031 funcionando.
    await expect(page.getByText(challenge.title).first()).toBeVisible({
      timeout: 30_000,
    })

    await expect(async () => {
      const sessions = await rest<Session[]>(
        stack,
        `sessions?select=id,status,points,challenge_id&user_id=eq.${userId}`,
      )
      expect(sessions.length).toBe(1)
      expect(sessions[0].challenge_id).toBe(challenge.id)
      sessionId = sessions[0].id
    }).toPass({ timeout: 30_000 })
  })

  await test.step('4. pedir pista debita hint e registra no ledger', async () => {
    await page.getByTestId('hint-1').click()

    // A resposta do stand-in, em pedaços, pelo caminho de streaming do tutor.
    await expect(
      page.getByText(/Onde você guardaria a leitura\?/),
      `rotas com erro: ${w.apiErrors.join(' | ') || '(nenhuma)'} / erros no cliente: ${w.errors.join(' | ') || '(nenhum)'}`,
    ).toBeVisible({ timeout: 30_000 })

    const hints = await rest<{ id: string; hint_level: number }[]>(
      stack,
      `hints_used?select=id,hint_level&session_id=eq.${sessionId}`,
    )
    expect(hints.length, 'o hint não foi debitado no servidor').toBe(1)
    expect(hints[0].hint_level).toBe(1)

    const usage = await rest<{ route: string; input_tokens: number }[]>(
      stack,
      `ai_usage?select=route,input_tokens&session_id=eq.${sessionId}`,
    )
    expect(usage.some((u) => u.route === 'tutor')).toBe(true)
  })

  await test.step('5. submeter grava a evidência contada no servidor', async () => {
    await page.getByTestId('submit-work').click()

    await expect(page.getByText(/caminho de leitura está coberto/)).toBeVisible({
      timeout: 60_000,
    })

    await expect(async () => {
      const subs = await rest<
        { node_count: number | null; edge_count: number | null; code: string }[]
      >(
        stack,
        `code_submissions?select=node_count,edge_count,code&session_id=eq.${sessionId}`,
      )
      expect(subs.length).toBe(1)
      // Contado pelo servidor a partir da cena, não declarado pelo cliente.
      expect(subs[0].node_count).toBe(3)
      expect(subs[0].edge_count).toBe(2)
    }).toPass({ timeout: 30_000 })

    // E o portão da 030 deixou passar: a sessão fechou com pontos.
    await expect(async () => {
      const [session] = await rest<Session[]>(
        stack,
        `sessions?select=id,status,points,challenge_id&id=eq.${sessionId}`,
      )
      expect(session.status).toBe('completed')
      expect(session.points, 'a sessão não pontuou').not.toBeNull()
      expect(session.points!).toBeGreaterThan(0)
    }).toPass({ timeout: 30_000 })
  })

  await test.step('6. o replay público renderiza a submissão', async () => {
    const replay = await context.newPage()
    const replayWatch = watch(replay)
    await replay.goto(`replay/${sessionId}`)
    // O título da página carrega o desafio e a independência — se o replay
    // tivesse dado notFound, não existiria.
    await expect(replay).toHaveTitle(
      new RegExp(`${escapeRegExp(challenge.title)}.*independent`),
    )
    await expect(replay.getByText(challenge.title).first()).toBeVisible()
    expect(replayWatch.offenders).toEqual([])
    await replay.close()
  })

  // Nenhuma requisição saiu para a produção em nenhum dos passos.
  expect(w.offenders, 'a página falou com um host de produção').toEqual([])
})

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
