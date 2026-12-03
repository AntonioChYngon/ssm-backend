// "% actual" de una recomendación, compartido por las consultas y avisos (HU-10, HU-14, HU-15, HU-17).
// Es el % del informe más reciente que la registró (su última versión), en cualquier estado: el último capturado (D13).
// Dentro de un semestre, el informe de seguimiento más reciente gana (D26).
// Si se decide usar solo informes aprobados, se cambia aquí y todas las pantallas siguen dando el mismo número.
import type { DataSource, EntityManager } from 'typeorm';

/**
 * recomendacionId → % del último informe capturado. Las que nunca se capturaron no vienen (cuentan como 0 %).
 * Si se proporciona fechaCorte, ignora los informes posteriores a ese día (HU-14).
 */
export const ultimosAvances = async (
  ds: DataSource | EntityManager,
  recomendacionIds: readonly string[],
  fechaCorte?: string,
) => {
  const avances = new Map<string, number>();
  for (const [rec, a] of await ultimosAvancesDetalle(ds, recomendacionIds, fechaCorte)) avances.set(rec, a.porcentaje);
  return avances;
};

/** Igual que ultimosAvances, pero con el avance_id de donde sale cada % (D26: para copiarlo a un informe de seguimiento). */
export const ultimosAvancesDetalle = async (
  ds: DataSource | EntityManager,
  recomendacionIds: readonly string[],
  fechaCorte?: string,
) => {
  const avances = new Map<string, { avanceId: string; porcentaje: number }>();
  if (!recomendacionIds.length) return avances;
  const filas: { recomendacion: string | number; avance: string | number; porcentaje: string | number }[] = await ds.query(
    `SELECT ar.recomendacion_id AS recomendacion, ar.avance_id AS avance, ar.porcentaje
     FROM avance_recomendacion ar
     JOIN version_informe vi ON vi.version_informe_id = ar.version_informe_id
     JOIN informe i ON i.informe_id = vi.informe_id
     WHERE ar.recomendacion_id IN (?)${fechaCorte ? ' AND i.fecha_corte <= ?' : ''}
     ORDER BY i.fecha_corte DESC, i.fecha_fin DESC, i.numero DESC, vi.numero_version DESC, ar.avance_id DESC`,
    fechaCorte ? [recomendacionIds, fechaCorte] : [recomendacionIds],
  );
  for (const f of filas) {
    const rec = String(f.recomendacion);
    if (!avances.has(rec)) avances.set(rec, { avanceId: String(f.avance), porcentaje: Number(f.porcentaje) });
  }
  return avances;
};

/** recomendacionId → evidencias registradas en cualquier informe (semáforo, D19). Las que no tienen ninguna no vienen. */
export const evidenciasPorRecomendacion = async (ds: DataSource | EntityManager, recomendacionIds: readonly string[]) => {
  const conteo = new Map<string, number>();
  if (!recomendacionIds.length) return conteo;
  const filas: { recomendacion: string | number; total: string | number }[] = await ds.query(
    `SELECT ar.recomendacion_id AS recomendacion, COUNT(*) AS total
     FROM evidencia e JOIN avance_recomendacion ar ON ar.avance_id = e.avance_id
     WHERE ar.recomendacion_id IN (?) GROUP BY ar.recomendacion_id`,
    [recomendacionIds],
  );
  for (const f of filas) conteo.set(String(f.recomendacion), Number(f.total));
  return conteo;
};

/** Promedio entero de varios %; null sin datos. */
export const avanceConsolidado = (porcentajes: readonly number[]) =>
  porcentajes.length ? Math.round(porcentajes.reduce((a, b) => a + b, 0) / porcentajes.length) : null;
