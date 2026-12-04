// LABS01-209 — o smoke de ponta a ponta (achado 3.6, metade "E2E").
//
// Três servidores sobem juntos: os dois stand-ins (plataforma e Anthropic) e
// a aplicação, com o ambiente apontado para a stack local que o Dia 5
// construiu. Nenhuma chave de produção, nenhuma chamada paga.
//
// POR QUE `next dev` E NÃO O PREVIEW DO CLOUDFLARE. O plano queria o runtime
// de produção, e `opennextjs-cloudflare preview` sobe o workerd localmente sem
// credencial nenhuma — mas duas coisas barram hoje:
//   1. `NEXT_PUBLIC_*` é inlinado no bundle do cliente em tempo de BUILD, então
//      um alvo de produção exigiria um build próprio do e2e, com as chaves
//      locais, antes de cada execução;
//   2. `wrangler.jsonc` traz o flag `global_fetch_strictly_public`, que manda o
//      `fetch` do worker sair pela internet pública e pode impedi-lo de
//      alcançar `127.0.0.1` — ou seja, o Supabase local e os stand-ins.
// As costuras que este smoke persegue (cookie, middleware, basePath, redirect,
// replay) existem igual nos dois runtimes, e o build de Workers já é validado
// pelo Dia 5. O alvo de produção fica registrado como próximo passo, com o
// item (2) a verificar antes.

import { defineConfig, devices } from '@playwright/test'
import { localStack } from './e2e/local-stack'

const BASE_PATH = '/socratic-dev'
// `localhost`, e não `127.0.0.1`: o `next dev` bloqueia recursos de dev vindos
// de outra origem, e trata os dois como origens diferentes. Com o IP, o socket
// de HMR e — o que importa aqui — o fetch de payload RSC de toda navegação do
// App Router são recusados, então `router.replace()` não sai do lugar e o teste
// vê a URL parada. Os stand-ins seguem no IP: quem fala com eles é o servidor,
// que não passa por essa checagem.
const APP_HOST = 'localhost'
const APP_PORT = 3000
const PLATFORM_PORT = 44401
const ANTHROPIC_PORT = 44402

const stack = localStack()

export default defineConfig({
  testDir: './e2e',
  // Um fluxo, em série: os passos compartilham sessão, desafio e banco.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],

  use: {
    // A barra final é obrigatória: sem ela, um `goto('design')` resolveria
    // para `/design` e jogaria o basePath fora (resolução de URL padrão). Os
    // caminhos nos testes são relativos, sem barra inicial, pelo mesmo motivo.
    baseURL: `http://${APP_HOST}:${APP_PORT}${BASE_PATH}/`,
    // O locale é fixado para o smoke não depender de Accept-Language da
    // máquina: `getLocale()` lê o cookie primeiro.
    locale: 'pt-BR',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },

  webServer: [
    {
      command: `node e2e/stands/platform-auth.mjs ${PLATFORM_PORT}`,
      url: `http://127.0.0.1:${PLATFORM_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      stdout: 'ignore',
    },
    {
      command: `node e2e/stands/anthropic.mjs ${ANTHROPIC_PORT}`,
      url: `http://127.0.0.1:${ANTHROPIC_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      stdout: 'ignore',
    },
    {
      command: `npx next dev -p ${APP_PORT}`,
      url: `http://${APP_HOST}:${APP_PORT}${BASE_PATH}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      // O Next NÃO sobrescreve variável que já existe no processo, então isto
      // vence o `.env.local` — que é o que mantém o smoke longe da produção.
      // A segunda trava está no spec: ele reprova se a página falar com
      // qualquer host que não seja local.
      env: {
        NEXT_PUBLIC_SUPABASE_URL: stack.apiUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.anonKey,
        SUPABASE_SERVICE_ROLE_KEY: stack.serviceKey,
        AUTH_API_URL: `http://127.0.0.1:${PLATFORM_PORT}`,
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${ANTHROPIC_PORT}`,
        ANTHROPIC_API_KEY: 'sk-ant-stand-in-nao-e-uma-chave',
        NEXT_PUBLIC_SITE_URL: `http://${APP_HOST}:${APP_PORT}`,
        // Sentry fora: o smoke não deve reportar nada a lugar nenhum.
        NEXT_PUBLIC_SENTRY_DSN: '',
      },
    },
  ],
})
