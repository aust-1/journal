import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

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
      // CSP posée en <meta> avec les empreintes des scripts de SvelteKit : aucun script inline
      // autorisé, aucune ressource externe. Les directives qu'une balise <meta> ignore
      // (frame-ancestors…) seront posées par le serveur (lot 4).
      csp: {
        mode: 'hash',
        directives: {
          'default-src': ['self'],
          'script-src': ['self'],
          'connect-src': ['self'],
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
});
