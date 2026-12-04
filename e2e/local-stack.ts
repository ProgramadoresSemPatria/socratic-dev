// LABS01-209 — de onde o smoke tira o banco, e a trava que garante que é o
// banco local.
//
// As chaves do Supabase local são as mesmas em qualquer máquina (são fixas na
// CLI), mas ficam FORA do repositório de propósito: são lidas de
// `supabase status -o env` na hora. Assim não há string parecida com chave
// versionada, e o dia em que a CLI mudar os valores nada aqui precisa mudar.
//
// A função `localStack()` se recusa a devolver qualquer coisa que não seja
// loopback. É a primeira de duas travas contra o pior resultado possível
// deste dia — um smoke que, por variável de ambiente mal resolvida, rodasse
// contra a produção, debitando hints de gente real e sujando as tabelas que a
// medição do Dia 4½ leu. A segunda trava está no próprio spec: ele falha se
// qualquer requisição da página sair para um host que não seja local.

import { execFileSync } from 'node:child_process'

export type LocalStack = {
  apiUrl: string
  anonKey: string
  serviceKey: string
  dbUrl: string
}

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/

/** `supabase status -o env`, parseado, validado como local. */
export function localStack(): LocalStack {
  const cli = process.env.SUPABASE_CLI ?? 'supabase'
  let raw: string
  try {
    raw = execFileSync(cli, ['status', '-o', 'env'], { encoding: 'utf8' })
  } catch (e) {
    throw new Error(
      `não consegui falar com a CLI do Supabase ("${cli}"). Suba a stack com ` +
        '`supabase start`, ou aponte SUPABASE_CLI para o binário.',
      { cause: e },
    )
  }

  const env: Record<string, string> = {}
  for (const line of raw.split('\n')) {
    const m = /^([A-Z_]+)="(.*)"$/.exec(line.trim())
    if (m) env[m[1]] = m[2]
  }

  const stack: LocalStack = {
    apiUrl: env.API_URL ?? '',
    anonKey: env.ANON_KEY ?? '',
    serviceKey: env.SERVICE_ROLE_KEY ?? '',
    dbUrl: env.DB_URL ?? '',
  }

  if (!LOOPBACK.test(stack.apiUrl)) {
    throw new Error(
      `a API do Supabase não é local ("${stack.apiUrl}"). O smoke NUNCA roda ` +
        'contra um projeto hospedado: ele debita hints e grava submissões.',
    )
  }
  if (!stack.anonKey || !stack.serviceKey) {
    throw new Error('`supabase status` não devolveu as chaves; a stack subiu?')
  }
  return stack
}

/**
 * A segunda trava. Lista de PROIBIDOS, não de permitidos: o que importa é
 * nunca tocar nestes três, e uma lista de permitidos reprovaria por causa de
 * analytics ou fonte externa — ruído que ensinaria a ignorar o smoke.
 *
 *   *.supabase.co              o banco de produção
 *   api.anthropic.com          a conta que paga
 *   api.borderlesscoding.com   as credenciais de gente real
 */
export const FORBIDDEN_HOSTS = [
  /\.supabase\.co$/,
  /^api\.anthropic\.com$/,
  /^api\.borderlesscoding\.com$/,
]

export function isForbiddenHost(hostname: string): boolean {
  return FORBIDDEN_HOSTS.some((re) => re.test(hostname))
}

type RestInit = {
  method?: string
  body?: unknown
  headers?: Record<string, string>
}

/**
 * Uma chamada ao PostgREST local como service role — é assim que o spec
 * confere o que o fluxo gravou no banco, sem passar pelas mesmas rotas que
 * está testando.
 */
export async function rest<T = unknown>(
  stack: LocalStack,
  path: string,
  init: RestInit = {},
): Promise<T> {
  const res = await fetch(`${stack.apiUrl}/rest/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: {
      apikey: stack.serviceKey,
      Authorization: `Bearer ${stack.serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`PostgREST ${res.status} em ${path}: ${text.slice(0, 300)}`)
  }
  return (text ? JSON.parse(text) : null) as T
}

/** Uma chamada à Admin API do Auth local (criar/apagar usuário do smoke). */
export async function authAdmin<T = unknown>(
  stack: LocalStack,
  path: string,
  init: RestInit = {},
): Promise<T> {
  const res = await fetch(`${stack.apiUrl}/auth/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: {
      apikey: stack.serviceKey,
      Authorization: `Bearer ${stack.serviceKey}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`Auth ${res.status} em ${path}: ${text.slice(0, 300)}`)
  }
  return (text ? JSON.parse(text) : null) as T
}
