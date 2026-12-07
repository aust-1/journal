<script lang="ts">
  import { encode } from 'uqr';

  let { text, label }: { text: string; label: string } = $props();

  // Modules dessinés en un seul chemin SVG, marge de 4 modules (norme). Toujours encre sur
  // papier, même en thème sombre : certains lecteurs ne savent pas lire un QR inversé.
  const qr = $derived(encode(text, { ecc: 'M', border: 4 }));
  const path = $derived(
    qr.data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join(''),
  );
</script>

<svg class="qr" viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label={label}>
  <rect width={qr.size} height={qr.size} fill="#e7e5df" />
  <path d={path} fill="#0b0c0e" shape-rendering="crispEdges" />
</svg>

<style>
  .qr {
    width: min(240px, 70vw);
    height: auto;
    /* Au-dessus du grain : un QR doit rester net. */
    position: relative;
    z-index: 51;
  }
</style>
