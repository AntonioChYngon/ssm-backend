// Mejora 5 · Calendario y línea del tiempo del ciclo (D20) · reglas puras sin base de datos.
// Arma los eventos a partir de lo que ya existe: metas (HU-12), fechas de cumplimiento (HU-04), periodos semestrales
// del informe (D9), recordatorios enviados (HU-10) y la vigencia del ciclo (HU-18). Solo lectura.
import { BadRequestException } from '@nestjs/common';
import { periodoDelInforme } from '../informes/reglas';

export const TIPOS_EVENTO = ['META', 'CUMPLIMIENTO', 'ENTREGA', 'RECORDATORIO', 'CICLO'] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

/**
 * PENDIENTE: aún no llega o no se cumple · CUMPLIDA: meta o recomendación alcanzada · VENCIDA: pasó sin cumplirse ·
 * ENTREGADA: informe enviado o validado · INFORMATIVO: recordatorios enviados y fechas del ciclo.
 */
export type EstadoEvento = 'PENDIENTE' | 'CUMPLIDA' | 'VENCIDA' | 'ENTREGADA' | 'INFORMATIVO';

export type EventoCalendario = {
  id: string;
  fecha: string;
  tipo: TipoEvento;
  estado: EstadoEvento;
  titulo: string;
  detalle: string;
  licenciaturaId: string;
  licenciatura: string;
  cicloId: string;
  ciclo: string;
  /** Área responsable de la recomendación (texto libre del plan); null en entregas y fechas del ciclo. */
  area: string | null;
  /** "Recomendación N" del plan; null si el evento no es de una recomendación. */
  numero: number | null;
  /** Pantalla donde se atiende o consulta, según el rol de quien pregunta. */
  enlace: string;
};

/** Rango máximo por consulta: un año y un mes, para que la vista del año completo quepa. */
export const DIAS_MAXIMOS_RANGO = 400;
const DIA_MS = 86_400_000;

export const sumarDias = (fecha: string, dias: number) => new Date(Date.parse(`${fecha}T00:00:00Z`) + dias * DIA_MS).toISOString().slice(0, 10);

/** Valida el rango pedido; sin fechas: de 30 días atrás a 6 meses adelante. */
export const rangoConsulta = (desde: string | undefined, hasta: string | undefined, hoy: string) => {
  const inicio = desde ?? sumarDias(hoy, -30);
  const fin = hasta ?? sumarDias(inicio, 210);
  if (fin < inicio) throw new BadRequestException('La fecha "hasta" debe ser posterior a "desde".');
  if ((Date.parse(fin) - Date.parse(inicio)) / DIA_MS > DIAS_MAXIMOS_RANGO) {
    throw new BadRequestException(`Consulta como máximo ${DIAS_MAXIMOS_RANGO} días a la vez.`);
  }
  return { desde: inicio, hasta: fin };
};

/** "META,ENTREGA" → ['META', 'ENTREGA']; sin valor, todos. 400 con un tipo desconocido. */
export const leerTipos = (texto: string | undefined): ReadonlySet<TipoEvento> => {
  if (!texto?.trim()) return new Set(TIPOS_EVENTO);
  const tipos = texto.split(',').map((t) => t.trim().toUpperCase());
  const desconocido = tipos.find((t) => !(TIPOS_EVENTO as readonly string[]).includes(t));
  if (desconocido) throw new BadRequestException(`Tipo de evento desconocido: ${desconocido}. Usa ${TIPOS_EVENTO.join(', ')}.`);
  return new Set(tipos as TipoEvento[]);
};

/** Minúsculas y sin acentos, para comparar áreas escritas a mano ("Secretaría" = "secretaria"). */
export const normalizar = (texto: string) => texto.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** ¿El área de la recomendación contiene lo buscado? Sin filtro, todo pasa. */
export const coincideArea = (area: string | null, filtro: string | undefined) => !filtro?.trim() || (area !== null && normalizar(area).includes(normalizar(filtro)));

/** Periodos semestrales del informe (D9) cuyo corte cae en [desde, hasta], dentro de la vigencia del ciclo. */
export const periodosEntre = (desde: string, hasta: string, vigenciaInicio: string, vigenciaFin: string) => {
  const periodos: NonNullable<ReturnType<typeof periodoDelInforme>>[] = [];
  let fecha = vigenciaInicio > desde ? vigenciaInicio : desde;
  const limite = vigenciaFin < hasta ? vigenciaFin : hasta;
  while (fecha <= limite) {
    const periodo = periodoDelInforme(fecha, vigenciaInicio, vigenciaFin);
    if (!periodo) break;
    if (periodo.fechaCorte >= desde && periodo.fechaCorte <= hasta) periodos.push(periodo);
    fecha = sumarDias(periodo.fin, 1);
  }
  return periodos;
};

/** Meta con % esperado: cumplida si el avance ya lo alcanzó; vencida si pasó la fecha sin alcanzarlo. */
export const estadoMeta = (fecha: string, esperado: number | null, avance: number, hoy: string): EstadoEvento => {
  if (avance >= (esperado ?? 100)) return 'CUMPLIDA';
  return fecha < hoy ? 'VENCIDA' : 'PENDIENTE';
};

/** Fecha de cumplimiento de una recomendación. */
export const estadoCumplimiento = (fecha: string, avance: number, hoy: string): EstadoEvento => {
  if (avance >= 100) return 'CUMPLIDA';
  return fecha < hoy ? 'VENCIDA' : 'PENDIENTE';
};

/** Entrega semestral: enviada o validada cuenta como entregada; si el periodo ya cerró sin enviarla, vencida. */
export const estadoEntrega = (fechaCorte: string, estadoInforme: string | null, hoy: string): EstadoEvento => {
  if (estadoInforme === 'EN_REVISION' || estadoInforme === 'APROBADO') return 'ENTREGADA';
  return fechaCorte < hoy ? 'VENCIDA' : 'PENDIENTE';
};

export type ClaveRecordatorio = { tipo: 'LIMITE' | 'VENCIDA' | 'REZAGO'; id: string };

/** Claves de recordatorio_enviado (HU-10): LIMITE:rec:fecha · VENCIDA:rec:fecha · REZAGO:meta:fecha:%. null si no se reconoce. */
export const leerClaveRecordatorio = (clave: string): ClaveRecordatorio | null => {
  const [tipo, id] = clave.split(':');
  if ((tipo === 'LIMITE' || tipo === 'VENCIDA' || tipo === 'REZAGO') && id && /^\d+$/.test(id)) return { tipo, id };
  return null;
};

export const TITULO_RECORDATORIO: Record<ClaveRecordatorio['tipo'], string> = {
  LIMITE: 'Aviso enviado: fecha límite próxima',
  VENCIDA: 'Aviso enviado: fecha límite vencida',
  REZAGO: 'Aviso enviado: rezago en una meta',
};

/** Orden del calendario: por fecha y, el mismo día, lo urgente primero. */
const PRIORIDAD: Record<EstadoEvento, number> = { VENCIDA: 0, PENDIENTE: 1, ENTREGADA: 2, CUMPLIDA: 3, INFORMATIVO: 4 };
export const ordenarEventos = (eventos: readonly EventoCalendario[]) =>
  [...eventos].sort(
    (a, b) => a.fecha.localeCompare(b.fecha) || PRIORIDAD[a.estado] - PRIORIDAD[b.estado] || a.licenciatura.localeCompare(b.licenciatura) || (a.numero ?? 0) - (b.numero ?? 0),
  );
