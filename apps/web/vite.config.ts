import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { API_ORIGIN } from './src/lib/platform/origin.ts';

export default defineConfig({
  plugins: [
    sveltekit({
      compilerOptions: {
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
      },
      // SPA : une seule page (index.html) que le serveur renvoie pour toute route inconnue ; le
      // même build est embarqué tel quel dans l'app Capacitor.
      adapter: adapter({ fallback: 'index.html', strict: true }),
      // Enregistré à la main (src/lib/app/updates.svelte.ts) : une nouvelle version attend
      // l'accord de l'utilisateur au lieu de s'activer seule.
      serviceWorker: { register: false },
      // CSP posée en <meta> avec les empreintes des scripts de SvelteKit : aucun script inline
      // autorisé, aucune ressource externe. Les directives qu'une balise <meta> ignore
      // (frame-ancestors…) seront posées par le serveur (lot 4).
      csp: {
        mode: 'hash',
        directives: {
          'default-src': ['self'],
          // Argon2id (libsodium) est du WebAssembly : 'wasm-unsafe-eval' en permet la compilation,
          // sans autoriser eval() en JavaScript.
          'script-src': ['self', 'wasm-unsafe-eval'],
          // L'app Capacitor (origine https://localhost) appelle l'API sur son domaine.
          'connect-src': ['self', API_ORIGIN],
          'img-src': ['self', 'data:'],
          'style-src': ['self', 'unsafe-inline'],
          'font-src': ['self'],
          'worker-src': ['self'],
          'manifest-src': ['self'],
          'object-src': ['none'],
          'base-uri': ['none'],
          'form-action': ['none'],
        },
      },
    }),
  ],
  build: {
    // Argon2id (WASM) et les dictionnaires zxcvbn : gros, mais chargés à la demande seulement.
    chunkSizeWarningLimit: 700,
  },
  server: {
    // En développement, l'API tourne à part (pnpm --filter @journal/server dev) ; même origine
    // vue du navigateur, comme en production derrière Caddy.
    proxy: { '/api': 'http://localhost:8080' },
  },
});
