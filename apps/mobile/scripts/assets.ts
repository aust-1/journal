// Icônes et écrans de démarrage Android et iOS : le monogramme « ER_ » de la charte
// (JetBrains Mono 800, « _ » orange) sur le fond sombre, rendu par Chromium. Les images
// produites sont versionnées ; relancer après un changement de charte :
//   pnpm --filter @journal/mobile assets
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { chromium, type Page } from '@playwright/test';

const ROOT = join(import.meta.dirname, '..');
const ANDROID_RES = join(ROOT, 'android/app/src/main/res');
const IOS_ASSETS = join(ROOT, 'ios/App/App/Assets.xcassets');

// tokens.css, thème sombre : fond, encre, signal.
const BG = '#0b0c0e';
const INK = '#eeece6';
const SIGNAL = '#ff5a1f';

/** Densités Android et leur facteur par rapport à mdpi. */
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 } as const;
/** Écrans de démarrage du modèle Capacitor, en portrait (largeur, hauteur). */
const SPLASH: Record<keyof typeof DENSITIES, readonly [number, number]> = {
  mdpi: [320, 480],
  hdpi: [480, 800],
  xhdpi: [720, 1280],
  xxhdpi: [960, 1600],
  xxxhdpi: [1280, 1920],
};

interface Shot {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  /** Largeur du monogramme, en fraction du petit côté. */
  readonly text: number;
  /** Fond transparent (avant-plan d'icône adaptative). */
  readonly transparent?: boolean;
  readonly round?: boolean;
}

function shots(): Shot[] {
  const list: Shot[] = [];
  for (const density of Object.keys(DENSITIES) as (keyof typeof DENSITIES)[]) {
    const k = DENSITIES[density];
    const mipmap = join(ANDROID_RES, `mipmap-${density}`);
    const icon = Math.round(48 * k);
    list.push({ path: join(mipmap, 'ic_launcher.png'), width: icon, height: icon, text: 0.7 });
    list.push({
      path: join(mipmap, 'ic_launcher_round.png'),
      width: icon,
      height: icon,
      text: 0.6,
      round: true,
    });
    // Icône adaptative : 108 dp, dont seuls les 66 dp centraux sont toujours visibles.
    const fg = Math.round(108 * k);
    list.push({
      path: join(mipmap, 'ic_launcher_foreground.png'),
      width: fg,
      height: fg,
      text: 0.5,
      transparent: true,
    });
    // Écran de démarrage avant Android 12 (au-delà, l'icône adaptative sur fond sombre).
    const [short, long] = SPLASH[density];
    for (const [orientation, w, h] of [
      ['port', short, long],
      ['land', long, short],
    ] as const) {
      list.push({
        path: join(ANDROID_RES, `drawable-${orientation}-${density}`, 'splash.png'),
        width: w,
        height: h,
        text: 0.3,
      });
    }
  }
  list.push({ path: join(ANDROID_RES, 'drawable/splash.png'), width: 480, height: 320, text: 0.3 });
  list.push({
    path: join(IOS_ASSETS, 'AppIcon.appiconset/AppIcon-512@2x.png'),
    width: 1024,
    height: 1024,
    text: 0.7,
  });
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    list.push({
      path: join(IOS_ASSETS, 'Splash.imageset', name),
      width: 2732,
      height: 2732,
      text: 0.2,
    });
  }
  return list;
}

async function fontDataUrl(): Promise<string> {
  const require = createRequire(import.meta.url);
  const css = require.resolve('@fontsource/jetbrains-mono/800.css');
  const file = join(dirname(css), 'files/jetbrains-mono-latin-800-normal.woff2');
  return `data:font/woff2;base64,${(await readFile(file)).toString('base64')}`;
}

async function render(page: Page, font: string, shot: Shot): Promise<Buffer> {
  const side = Math.min(shot.width, shot.height);
  // Chasse fixe de JetBrains Mono : 0,6 em par caractère, trois caractères.
  const size = (shot.text * side) / 1.8;
  await page.setViewportSize({ width: shot.width, height: shot.height });
  await page.setContent(`<!doctype html>
<style>
  @font-face { font-family: 'JM'; font-weight: 800; src: url(${font}) format('woff2'); }
  html { background: transparent; }
  html, body { margin: 0; height: 100%; }
  body {
    display: grid;
    place-items: center;
    background: ${shot.transparent === true ? 'transparent' : BG};
    border-radius: ${shot.round === true ? '50%' : '0'};
  }
  p { margin: 0; font: 800 ${size}px/1 'JM'; color: ${INK}; }
  span { color: ${SIGNAL}; }
</style>
<p>ER<span>_</span></p>`);
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({ omitBackground: shot.transparent === true || shot.round === true });
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const font = await fontDataUrl();
  for (const shot of shots()) {
    await mkdir(dirname(shot.path), { recursive: true });
    await writeFile(shot.path, await render(page, font, shot));
  }
} finally {
  await browser.close();
}
