// Mejora 10 · Panel técnico (D21) · reglas puras. Nada de lo que sale de aquí lleva contraseñas, tokens, servidores,
// usuarios ni rutas: los errores se traducen a mensajes genéricos por su código y los correos se enmascaran.

export type NivelEstado = 'OK' | 'ADVERTENCIA' | 'ERROR' | 'SIN_CONFIGURAR';

/** Resultado de una revisión: nivel, explicación para la Administración y, si se midió, cuánto tardó. */
export type EstadoServicio = { estado: NivelEstado; detalle: string; ms?: number };

/** Tiempo máximo de cada revisión: el panel nunca se queda esperando a un servicio caído. */
export const LIMITE_REVISION_MS = 10_000;

export class TiempoAgotado extends Error {
  readonly code = 'ETIMEDOUT';
}

/** Ejecuta una revisión con tiempo límite. */
export const conLimite = <T>(tarea: Promise<T>, ms = LIMITE_REVISION_MS): Promise<T> => {
  let temporizador: NodeJS.Timeout | undefined;
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => rechazar(new TiempoAgotado('La revisión no respondió a tiempo.')), ms);
  });
  return Promise.race([tarea, limite]).finally(() => clearTimeout(temporizador));
};

const POR_CODIGO: Record<string, string> = {
  ETIMEDOUT: 'No respondió a tiempo',
  ESOCKET: 'Falló la conexión (revisa el puerto y si usa conexión segura)',
  ECONNREFUSED: 'Rechazó la conexión: el servicio no está corriendo o el puerto es otro',
  ECONNRESET: 'Cortó la conexión',
  ENOTFOUND: 'No se encontró el servidor',
  EDNS: 'No se encontró el servidor',
  EAUTH: 'Usuario o contraseña rechazados',
  ENOENT: 'No existe',
  EACCES: 'Sin permiso',
  EPERM: 'Sin permiso',
  EROFS: 'Es de solo lectura',
  ER_ACCESS_DENIED_ERROR: 'Usuario o contraseña de la base rechazados',
  ER_BAD_DB_ERROR: 'La base de datos configurada no existe',
  ER_NO_SUCH_TABLE: 'Falta una tabla: aplica las migraciones pendientes',
  PROTOCOL_CONNECTION_LOST: 'Se perdió la conexión',
};

/**
 * Mensaje seguro para un error: solo por su código conocido, nunca el texto original (que suele traer servidores,
 * puertos, usuarios o rutas). Lo desconocido queda como "Error inesperado (código X)".
 */
export const mensajeSeguro = (error: unknown): string => {
  const codigo = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
  if (codigo && POR_CODIGO[codigo]) return POR_CODIGO[codigo];
  if (error instanceof TiempoAgotado) return POR_CODIGO.ETIMEDOUT;
  return /^[A-Z_0-9]{2,40}$/.test(codigo) ? `Error inesperado (código ${codigo})` : 'Error inesperado';
};

/** "coordinacion.derecho@acatlan.unam.mx" → "co•••@acatlan.unam.mx". */
export const enmascararCorreo = (correo: string) => {
  const [usuario = '', dominio = ''] = correo.split('@');
  return dominio ? `${usuario.slice(0, 2)}•••@${dominio}` : '•••';
};

/** El peor nivel manda: un ERROR pinta el panel en rojo; SIN_CONFIGURAR y ADVERTENCIA, en amarillo. */
export const estadoGeneral = (estados: readonly NivelEstado[]): 'OK' | 'ADVERTENCIA' | 'ERROR' => {
  if (estados.includes('ERROR')) return 'ERROR';
  if (estados.some((e) => e !== 'OK')) return 'ADVERTENCIA';
  return 'OK';
};

/** Días desde una fecha ISO hasta `ahora` (redondeado hacia abajo). */
export const diasDesde = (iso: string, ahora = new Date()) => Math.floor((ahora.getTime() - Date.parse(iso)) / 86_400_000);

/** Respaldo: al día con menos de 8 días; advertencia si es más viejo o si nunca se ha hecho. */
export const DIAS_RESPALDO_VIGENTE = 7;
export const estadoRespaldo = (fecha: string | null, ahora = new Date()): EstadoServicio => {
  if (!fecha) return { estado: 'ADVERTENCIA', detalle: 'No hay registro de respaldos. Corre npm run respaldo en el servidor.' };
  const dias = diasDesde(fecha, ahora);
  if (dias > DIAS_RESPALDO_VIGENTE) return { estado: 'ADVERTENCIA', detalle: `El último respaldo tiene ${dias} días.` };
  return { estado: 'OK', detalle: dias === 0 ? 'Respaldo de hoy.' : `Respaldo de hace ${dias} ${dias === 1 ? 'día' : 'días'}.` };
};

/**
 * Recordatorios: advertencia si no corrieron en las últimas 36 horas (corren al arrancar y cada día) o si la última
 * ejecución falló; sin configurar si están desactivados.
 */
export const estadoRecordatorios = (activos: boolean, ultima: { fecha: string; ok: boolean } | null, ahora = new Date()): EstadoServicio => {
  if (!activos) return { estado: 'SIN_CONFIGURAR', detalle: 'Los recordatorios automáticos están desactivados (RECORDATORIOS_ACTIVOS).' };
  if (!ultima) return { estado: 'ADVERTENCIA', detalle: 'Aún no hay registro de ninguna ejecución.' };
  if (!ultima.ok) return { estado: 'ERROR', detalle: 'La última ejecución falló; revisa la consola del backend.' };
  const horas = (ahora.getTime() - Date.parse(ultima.fecha)) / 3_600_000;
  if (horas > 36) return { estado: 'ADVERTENCIA', detalle: `La última ejecución fue hace ${Math.floor(horas / 24)} días.` };
  return { estado: 'OK', detalle: 'Se ejecutaron en las últimas 24 horas.' };
};
