import { EMPTY_FILTER, type Filter } from '@journal/core';

// Filtre actif du calendrier, gardé en mémoire pour l'export (« filtre courant ») et pour les
// conditions de texte, qui ne vont jamais dans l'URL.

class View {
  filter = $state.raw<Filter>(EMPTY_FILTER);
}

export const view = new View();
