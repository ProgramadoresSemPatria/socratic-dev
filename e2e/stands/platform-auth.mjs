// LABS01-209 — stand-in da API de autenticação da plataforma.
//
// As credenciais vivem na Borderless Coding: `signInWithPlatform`
// (src/features/auth/actions.ts) faz POST em
// `${AUTH_API_URL}/api/auth/signin` e só então cria o usuário no Supabase SEM
// senha e gera o magic link que o /login troca por sessão.
//
// Sem este arquivo, um smoke que entre pela tela de login exigiria a senha de
// uma conta real nos secrets do CI, dependeria de uma API de terceiro em
// produção estar no ar a cada PR, e escreveria em `auth.users` da produção
// toda vez que rodasse.
//
// Com ele, `AUTH_API_URL` aponta para cá e o caminho INTEIRO do login roda de
// verdade — server action, createUser, generateLink, verifyOtp, cookie,
// middleware, redirect. É melhor do que injetar um cookie com o service role,
// que pularia justamente a costura que o dia existe para cobrir.
//
// Uso: node e2e/stands/platform-auth.mjs [porta]

import { createServer } from 'node:http'

const PORT = Number(process.argv[2] ?? 44401)

/** A senha que o smoke usa. Qualquer outra recebe 401, como a de verdade. */
const PASSWORD = 'senha-do-smoke'

const USER = {
  id: 'plat_e2e_0001',
  email: 'smoke@e2e.local',
  name: 'Aluna do Smoke',
  username: 'smoke-e2e',
  careerStage: 'mid',
}

function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('ok')
    return
  }

  if (req.method !== 'POST' || !req.url.startsWith('/api/auth/signin')) {
    json(res, 404, { error: 'not found' })
    return
  }

  let raw = ''
  req.on('data', (chunk) => {
    raw += chunk
    // Um corpo gigante aqui só poderia ser bug do teste.
    if (raw.length > 10_000) req.destroy()
  })
  req.on('end', () => {
    let body
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      json(res, 400, { error: 'invalid json' })
      return
    }
    // O contrato que o action espera: 2xx com data.user, 4xx para credencial
    // errada, 5xx para indisponibilidade. O smoke só usa o primeiro, mas o
    // 401 fica aqui porque é o que torna o stand-in um contrato e não um
    // "sim" automático.
    if (body.password !== PASSWORD) {
      json(res, 401, { error: 'invalid credentials' })
      return
    }
    json(res, 200, {
      data: { user: { ...USER, email: String(body.email ?? USER.email) } },
    })
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[platform-auth] 127.0.0.1:${PORT}`)
})
