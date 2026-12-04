// LABS01-209 — stand-in de api.anthropic.com, promovido do scratchpad.
//
// Nasceu no Dia 3 como script temporário para inspecionar prompts sem gastar
// token. Agora vive no repositório porque o smoke depende dele: sem isto,
// "pedir hint ao tutor" e "submeter o diagrama" seriam duas chamadas pagas de
// verdade a cada PR, e as respostas viriam diferentes a cada execução.
//
// `new Anthropic()` honra `ANTHROPIC_BASE_URL` (verificado no Dia 4), então
// apontá-la para cá é tudo o que a aplicação precisa saber.
//
// O que ele devolve depende do prompt, porque as três rotas esperam formatos
// diferentes: o tutor quer prosa, o review quer bullets, o solve quer JSON.
// A escolha é feita por marcador do próprio system prompt do produto — se um
// prompt mudar de forma a não casar mais, o stand-in cai no caso do tutor e o
// teste que depende do formato falha, que é o lado seguro.
//
// Uso: node e2e/stands/anthropic.mjs [porta]

import { createServer } from 'node:http'

const PORT = Number(process.argv[2] ?? 44402)

const TUTOR_REPLY =
  'Pista: esse catálogo é lido muito mais do que escrito. Onde você guardaria a leitura?'

const REVIEW_REPLY = [
  '- O caminho de leitura está coberto: cliente, serviço e banco.',
  '- Falta dizer onde o cache invalida quando o catálogo muda.',
  '- Pergunta: o que acontece no primeiro acesso depois de um deploy?',
].join('\n')

const SOLVE_REPLY = JSON.stringify({
  nodes: [
    { id: 'web', label: 'Web', type: 'client' },
    { id: 'api', label: 'API', type: 'service' },
    { id: 'cache', label: 'Cache', type: 'cache' },
    { id: 'db', label: 'Postgres', type: 'database' },
  ],
  edges: [
    { from: 'web', to: 'api' },
    { from: 'api', to: 'cache' },
    { from: 'api', to: 'db' },
  ],
  teach: {
    flow: 'O cliente fala com a API, que lê do cache antes de ir ao banco.',
    components: [{ id: 'cache', why: 'Absorve a leitura repetida do catálogo.' }],
    questions: ['Quem invalida esse cache?', 'E se o cache cair no pico?'],
  },
})

/** Qual rota do produto está chamando, pelo marcador do system prompt. */
function replyFor(body) {
  const system = JSON.stringify(body?.system ?? '')
  // solve-paste.ts — os dois kinds dizem "PLATAFORMA DE ENSINO"
  if (system.includes('PLATAFORMA DE ENSINO')) return SOLVE_REPLY
  // review.ts — os dois kinds pedem "NO MÁXIMO 5 bullets"
  if (system.includes('5 bullets')) return REVIEW_REPLY
  return TUTOR_REPLY
}

function sse(res, text) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  // Números de uso fixos: é o que faz `recordAiUsage` gravar linha no ledger e
  // o `settle` do teto rodar, então o smoke pode asserir os dois.
  send('message_start', {
    type: 'message_start',
    message: {
      id: 'msg_stand_0001',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-5',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 1200,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    },
  })
  send('content_block_start', {
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  })
  // Em pedaços, para o caminho de streaming do tutor ser exercitado de fato.
  for (const piece of text.match(/[\s\S]{1,40}/g) ?? []) {
    send('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: piece },
    })
  }
  send('content_block_stop', { type: 'content_block_stop', index: 0 })
  send('message_delta', {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 180 },
  })
  send('message_stop', { type: 'message_stop' })
  res.end()
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('ok')
    return
  }
  if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ type: 'error', error: { message: 'not found' } }))
    return
  }

  let raw = ''
  req.on('data', (chunk) => {
    raw += chunk
    // Uma imagem do canvas em base64 cabe aqui com folga.
    if (raw.length > 20_000_000) req.destroy()
  })
  req.on('end', () => {
    let body
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { message: 'bad json' } }))
      return
    }
    sse(res, replyFor(body))
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[anthropic-stand] 127.0.0.1:${PORT}`)
})
