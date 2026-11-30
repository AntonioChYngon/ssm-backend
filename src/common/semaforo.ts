// Semáforo de riesgo de una recomendación (D19). Reglas deterministas, sin IA, configurables por variables de entorno.
// Usa los mismos datos que los recordatorios (HU-10) y los dashboards: fecha de cumplimiento, metas con fecha y %
// esperado (hitos HU-12), % del último informe capturado (D13) y evidencias registradas.
//
// Orden de las reglas (gana la primera que aplica):
//   1. VERDE    · Cumplida: el avance llegó a 100 %.
//   2. GRIS     · Información insuficiente: sin fecha de cumplimiento, o sin ninguna meta con fecha y % esperado.
//   3. ROJO     · Atrasada: pasó la fecha de cumplimiento sin llegar a 100 %.
//   4. ROJO     · Incumplimiento: el avance está SEMAFORO_PUNTOS_ROJO puntos o más debajo de lo esperado a la fecha.
//   5. GRIS     · Sin avance capturado todavía (y sin metas vencidas que lo pongan en rojo).
//   6. AMARILLO · Faltan SEMAFORO_DIAS_AMARILLO días o menos para la fecha de cumplimiento.
//   7. AMARILLO · Va debajo de lo esperado (menos puntos que el umbral rojo).
//   8. AMARILLO · Tiene avance pero ninguna evidencia (si SEMAFORO_SIN_EVIDENCIA_AMARILLO=true).
//   9. VERDE    · En tiempo.
import { diasEntre } from '../modules/recordatorios/reglas';

export type ColorSemaforo = 'VERDE' | 'AMARILLO' | 'ROJO' | 'GRIS';

export type UmbralesSemaforo = {
  /** Días antes de la fecha de cumplimiento en que se pasa a amarillo. */
  diasAmarillo: number;
  /** Puntos de % debajo de lo esperado a partir de los cuales se pasa a rojo. */
  puntosRojo: number;
  /** Avance mayor a 0 sin ninguna evidencia cuenta como riesgo (amarillo). */
  sinEvidenciaAmarillo: boolean;
};

export const UMBRALES_PREDETERMINADOS: UmbralesSemaforo = { diasAmarillo: 30, puntosRojo: 10, sinEvidenciaAmarillo: true };

export type EntradaSemaforo = {
  fechaCumplimiento: string | null;
  metas: ReadonlyArray<{ fechaCompromiso: string | null; porcentajeEsperado: number | null }>;
  /** % de avance; null si nunca se ha capturado. */
  avance: number | null;
  /** Evidencias registradas para la recomendación. */
  evidencias: number;
};

export type Semaforo = {
  color: ColorSemaforo;
  /** Explicación corta para mostrar junto al color ("Faltan 12 días", "15 puntos debajo de lo esperado"). */
  motivo: string;
  /** % que ya debería llevar a la fecha según sus metas vencidas; null si aún no vence ninguna. */
  esperado: number | null;
  avance: number | null;
  /** Días para la fecha de cumplimiento (negativo si ya pasó); null sin fecha. */
  diasRestantes: number | null;
};

/** Mayor % esperado de las metas con fecha hasta `fecha` (incluida); null si ninguna ha vencido. */
const esperadoA = (metas: EntradaSemaforo['metas'], fecha: string): number | null => {
  const vencidas = metas.filter((m) => m.fechaCompromiso !== null && m.porcentajeEsperado !== null && m.fechaCompromiso <= fecha);
  return vencidas.length ? Math.max(...vencidas.map((m) => m.porcentajeEsperado as number)) : null;
};

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Color del semáforo de una recomendación a la fecha `fecha` (YYYY-MM-DD, hora de la Ciudad de México). */
export const semaforoDe = (e: EntradaSemaforo, fecha: string, u: UmbralesSemaforo = UMBRALES_PREDETERMINADOS): Semaforo => {
  const diasRestantes = e.fechaCumplimiento ? diasEntre(fecha, e.fechaCumplimiento) : null;
  const esperado = esperadoA(e.metas, fecha);
  const base = { esperado, avance: e.avance, diasRestantes };
  const resultado = (color: ColorSemaforo, motivo: string): Semaforo => ({ color, motivo, ...base });

  if (e.avance !== null && e.avance >= 100) return resultado('VERDE', 'Cumplida');
  if (!e.fechaCumplimiento || diasRestantes === null) return resultado('GRIS', 'Sin fecha de cumplimiento');
  if (!e.metas.some((m) => m.fechaCompromiso !== null && m.porcentajeEsperado !== null)) return resultado('GRIS', 'Sin metas con fecha y % esperado');

  const actual = e.avance ?? 0;
  if (diasRestantes < 0) return resultado('ROJO', `Venció hace ${plural(-diasRestantes, 'día', 'días')} con ${actual} %`);
  const brecha = esperado === null ? 0 : esperado - actual;
  if (brecha >= u.puntosRojo) return resultado('ROJO', `${plural(brecha, 'punto', 'puntos')} debajo de lo esperado (${esperado} %)`);
  if (e.avance === null) return resultado('GRIS', 'Sin avance capturado');

  if (diasRestantes <= u.diasAmarillo) {
    return resultado('AMARILLO', diasRestantes === 0 ? 'Vence hoy' : `Faltan ${plural(diasRestantes, 'día', 'días')} para la fecha de cumplimiento`);
  }
  if (brecha > 0) return resultado('AMARILLO', `${plural(brecha, 'punto', 'puntos')} debajo de lo esperado (${esperado} %)`);
  if (u.sinEvidenciaAmarillo && e.avance > 0 && e.evidencias === 0) return resultado('AMARILLO', 'Tiene avance pero ninguna evidencia');
  return resultado('VERDE', 'En tiempo');
};

export type ConteoSemaforo = Record<ColorSemaforo, number>;

export const contarSemaforos = (semaforos: readonly Pick<Semaforo, 'color'>[]): ConteoSemaforo => {
  const conteo: ConteoSemaforo = { ROJO: 0, AMARILLO: 0, VERDE: 0, GRIS: 0 };
  for (const s of semaforos) conteo[s.color] += 1;
  return conteo;
};

const entero = (valor: string | undefined, predeterminado: number, minimo: number, maximo: number) => {
  if (valor === undefined || valor.trim() === '') return predeterminado;
  const n = Number(valor);
  return Number.isInteger(n) && n >= minimo && n <= maximo ? n : predeterminado;
};

/** Umbrales desde el entorno (SEMAFORO_*). Un valor inválido usa el predeterminado en lugar de romper el arranque. */
export const umbralesSemaforo = (entorno: Record<string, string | undefined> = process.env): UmbralesSemaforo => ({
  diasAmarillo: entero(entorno.SEMAFORO_DIAS_AMARILLO, UMBRALES_PREDETERMINADOS.diasAmarillo, 0, 365),
  puntosRojo: entero(entorno.SEMAFORO_PUNTOS_ROJO, UMBRALES_PREDETERMINADOS.puntosRojo, 1, 100),
  sinEvidenciaAmarillo: (entorno.SEMAFORO_SIN_EVIDENCIA_AMARILLO ?? 'true').trim().toLowerCase() !== 'false',
});
