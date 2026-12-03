// D24 · Varias áreas responsables por recomendación. Se guardan en recomendacion.area_responsable unidas con "; "
// (ningún nombre del catálogo lleva ";"), así exportaciones, bitácora y calendario siguen leyendo un solo texto.

export const SEPARADOR_AREAS = '; ';
export const MAX_AREAS = 10;

/** Texto guardado → lista de áreas, sin vacías ni repetidas. */
export const separarAreas = (texto: string | null | undefined): string[] =>
  [...new Set((texto ?? '').split(';').map((a) => a.trim()).filter(Boolean))];

/** Lista capturada → texto para guardar (null si no hay ninguna). Conserva el orden en que se eligieron. */
export const unirAreas = (areas: ReadonlyArray<string>): string | null => {
  const limpias = [...new Set(areas.map((a) => a.trim()).filter(Boolean))];
  return limpias.length ? limpias.join(SEPARADOR_AREAS) : null;
};
