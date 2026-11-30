// Marcas del sistema (D21): última ejecución de recordatorios y último respaldo, para el panel técnico.
// Tabla marca_sistema (migración 2026-11-30_marcas_sistema.sql). Si la tabla aún no existe, leer devuelve null y
// escribir solo avisa en consola: una marca nunca debe romper la operación que la registra.
import { Logger } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';

export type ClaveMarca = 'recordatorios' | 'respaldo';

const logger = new Logger('MarcasSistema');

export const guardarMarca = async (ds: DataSource | EntityManager, clave: ClaveMarca, valor: Record<string, unknown>) => {
  try {
    await ds.query('INSERT INTO marca_sistema (clave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)', [clave, JSON.stringify(valor)]);
  } catch (error) {
    logger.warn(`No se pudo guardar la marca "${clave}" (¿falta la migración 2026-11-30_marcas_sistema.sql?): ${(error as Error).message}`);
  }
};

/** Valor guardado de una marca; null si no existe o si la tabla todavía no se crea. */
export const leerMarca = async <T>(ds: DataSource | EntityManager, clave: ClaveMarca): Promise<T | null> => {
  try {
    const [fila]: { valor: string }[] = await ds.query('SELECT valor FROM marca_sistema WHERE clave = ?', [clave]);
    return fila ? (JSON.parse(fila.valor) as T) : null;
  } catch {
    return null;
  }
};
