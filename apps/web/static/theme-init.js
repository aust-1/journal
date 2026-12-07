// Applique le thème choisi avant le premier rendu, pour éviter un flash clair → sombre.
// Fichier statique (et non script inline) pour rester compatible avec la CSP par empreintes.
// Seule donnée non chiffrée gardée par l'application hors IndexedDB : 'light' ou 'dark'.
try {
  var t = localStorage.getItem('journal-theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch {
  /* stockage indisponible : on suit le système */
}
