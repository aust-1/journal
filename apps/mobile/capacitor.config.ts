import type { CapacitorConfig } from '@capacitor/cli';

// Application Android (et iOS, configurée mais non construite) : embarque tel quel le build de
// apps/web. La WebView sert l'app depuis https://localhost, la seule origine (avec
// capacitor://localhost sous iOS) que le serveur admet en CORS ; l'API est appelée en Bearer.
const config: CapacitorConfig = {
  appId: 'fr.eliottroussille.journal',
  appName: 'journal_',
  webDir: '../web/build',
  android: {
    // Aucun contenu en clair (http) dans la WebView, aucun débogage distant hors build debug.
    allowMixedContent: false,
  },
  plugins: {
    // Masqué par l'app une fois la session chargée (src/lib/platform/native.ts).
    SplashScreen: { launchAutoHide: false, backgroundColor: '#0b0c0e' },
  },
};

export default config;
