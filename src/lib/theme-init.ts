// O script anti-flash de tema, fora da fronteira de cliente.
//
// Achado pelo smoke do LABS01-209, na primeira execução dele, e confirmado em
// produção (`curl https://labs.borderlesscoding.com/socratic-dev/login`):
//
//   <script>function() {
//     throw new Error("Attempted to call themeInitScript() from the server but
//     themeInitScript is on the client...") };try{var m=document.cookie...
//
// A constante morava em `src/lib/theme.tsx`, que é `'use client'`. Quando um
// Server Component importa um valor que não é componente de um módulo de
// cliente, o Next troca esse valor por um stub de client reference — e o
// `layout.tsx` interpolava o stub dentro de `dangerouslySetInnerHTML`. O
// resultado é `function() {...}` como statement, ou seja um SyntaxError que
// derruba a TAG INTEIRA: nem o tema nem o `lang` do documento eram aplicados
// antes da hidratação.
//
// Efeito prático na produção, desde que o arquivo nasceu: o flash de tema que
// este script existe para evitar sempre aconteceu. Por isso ele vive aqui, num
// módulo sem `'use client'`, de onde o layout pode lê-lo de verdade.

export const THEME_KEY = 'theme'

export const themeInitScript = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');var d=t?(t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches)):true;if(d)document.documentElement.classList.add('dark')}catch(e){document.documentElement.classList.add('dark')}})()`
