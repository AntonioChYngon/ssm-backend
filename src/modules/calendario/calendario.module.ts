// Mejora 5 · Calendario y línea del tiempo del ciclo (D20).
//   GET /calendario?desde&hasta&licenciaturaIds&cicloId&area&tipos
// Eventos de los ciclos (no dados de baja) cuya vigencia toca el rango: metas, fechas de cumplimiento, entregas
// semestrales, recordatorios enviados e inicio/fin del ciclo. Captura y Auxiliar solo ven su licenciatura.
// El estado de metas y recomendaciones usa el % del último informe capturado (D13), como semáforo y recordatorios.
import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsDateString, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { DataSource } from 'typeorm';
import { Roles, UsuarioActual, UsuarioToken } from '../../common/auth';
import { ultimosAvances } from '../../common/avances';
import { Rol } from '../../common/enums';
import { leerLicenciaturaIds, PATRON_LICENCIATURAS } from '../../common/licenciaturas';
import { hoyEnMexico, validarId } from '../planes/reglas';
import { separarAreas } from '../../common/areas';
import {
  coincideArea,
  estadoCumplimiento,
  estadoEntrega,
  estadoMeta,
  type EventoCalendario,
  leerClaveRecordatorio,
  leerTipos,
  ordenarEventos,
  periodosEntre,
  rangoConsulta,
  TITULO_RECORDATORIO,
  type TipoEvento,
} from './reglas';

export class FiltroCalendarioDto {
  @IsOptional() @IsDateString({ strict: true }) desde?: string;
  @IsOptional() @IsDateString({ strict: true }) hasta?: string;
  @IsOptional() @Matches(PATRON_LICENCIATURAS) licenciaturaIds?: string;
  @IsOptional() @Matches(/^\d{1,19}$/) cicloId?: string;
  @IsOptional() @IsString() @MaxLength(120) area?: string;
  @IsOptional() @Matches(/^[A-Za-z,]{1,80}$/) tipos?: string;
}

/** Contrato (Calendario en ssm-frontend/src/lib/types.ts). */
export type Calendario = {
  desde: string;
  hasta: string;
  hoy: string;
  eventos: EventoCalendario[];
  /** Ciclos que aparecen en el rango (para el filtro de ciclo). */
  ciclos: { id: string; nombre: string; licenciatura: string }[];
  /** Áreas responsables escritas en esos planes (para sugerir en el filtro). */
  areas: string[];
};

type FilaCiclo = { id: string | number; licenciatura_id: string | number; licenciatura: string; nombre: string; vigencia_inicio: string; vigencia_fin: string; version_id: string | number | null };
type FilaRecomendacion = { id: string | number; version_id: string | number; descripcion: string; area: string | null; fecha: string | null };
type FilaMeta = { id: string | number; rec: string | number; descripcion: string; fecha: string | null; porcentaje: string | number | null };
type FilaInforme = { ciclo_id: string | number; periodo: string; fecha_corte: string; version_id: string | number | null; estado: string | null };
type FilaRecordatorio = { clave: string; licenciatura_id: string | number; enviado_en: Date | string };

type Enlaces = {
  plan: (versionId: string) => string;
  metas: (versionId: string) => string;
  informe: (versionInformeId: string) => string;
  informes: string;
  avance: string;
  ciclo: string;
};

const dia = (v: string | Date | null) => (v === null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const corto = (texto: string, max = 140) => (texto.length > max ? `${texto.slice(0, max - 1)}…` : texto);

@Injectable()
export class CalendarioService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async consultar(usuario: UsuarioToken, filtros: FiltroCalendarioDto): Promise<Calendario> {
    const hoy = hoyEnMexico();
    const { desde, hasta } = rangoConsulta(filtros.desde, filtros.hasta, hoy);
    const tipos = leerTipos(filtros.tipos);
    const admin = usuario.rol === Rol.ADMINISTRADOR;
    const licenciaturas = admin ? leerLicenciaturaIds(filtros.licenciaturaIds) : [usuario.licenciaturaId ?? '0'];
    if (filtros.cicloId) validarId(filtros.cicloId, 'el ciclo');

    const condiciones = ["c.estado <> 'BAJA'", 'c.vigencia_inicio <= ?', 'c.vigencia_fin >= ?'];
    const valores: unknown[] = [hasta, desde];
    if (licenciaturas) {
      condiciones.push('c.licenciatura_id IN (?)');
      valores.push(licenciaturas);
    }
    if (filtros.cicloId) {
      condiciones.push('c.ciclo_id = ?');
      valores.push(filtros.cicloId);
    }
    const ciclos: FilaCiclo[] = await this.ds.query(
      `SELECT c.ciclo_id AS id, c.licenciatura_id, l.nombre AS licenciatura, c.nombre, c.vigencia_inicio, c.vigencia_fin,
              vp.version_plan_id AS version_id
       FROM ciclo_acreditacion c
       JOIN licenciatura l ON l.licenciatura_id = c.licenciatura_id
       LEFT JOIN version_plan vp ON vp.ciclo_id = c.ciclo_id
         AND vp.numero_version = (SELECT MAX(x.numero_version) FROM version_plan x WHERE x.ciclo_id = c.ciclo_id)
       WHERE ${condiciones.join(' AND ')}
       ORDER BY l.nombre, c.vigencia_inicio`,
      valores,
    );
    const vacio: Calendario = { desde, hasta, hoy, eventos: [], ciclos: [], areas: [] };
    if (!ciclos.length) return vacio;

    const versiones = ciclos.filter((c) => c.version_id !== null).map((c) => String(c.version_id));
    const recs: FilaRecomendacion[] = versiones.length
      ? await this.ds.query(
          `SELECT r.recomendacion_id AS id, i.version_plan_id AS version_id, r.descripcion, r.area_responsable AS area, r.fecha_cumplimiento AS fecha
           FROM recomendacion r JOIN indicador i ON i.indicador_id = r.indicador_id
           WHERE i.version_plan_id IN (?) ORDER BY i.version_plan_id, i.orden, r.orden`,
          [versiones],
        )
      : [];
    const recIds = recs.map((r) => String(r.id));
    const [metas, avances, informes, recordatorios]: [FilaMeta[], Map<string, number>, FilaInforme[], FilaRecordatorio[]] = await Promise.all([
      recIds.length
        ? this.ds.query(
            'SELECT meta_id AS id, recomendacion_id AS rec, descripcion, fecha_compromiso AS fecha, porcentaje_esperado AS porcentaje FROM meta WHERE recomendacion_id IN (?) ORDER BY orden',
            [recIds],
          )
        : Promise.resolve([]),
      ultimosAvances(this.ds, recIds),
      this.ds.query(
        `SELECT i.ciclo_id, i.nombre_periodo AS periodo, i.fecha_corte, vi.version_informe_id AS version_id, vi.estado
         FROM informe i
         LEFT JOIN version_informe vi ON vi.informe_id = i.informe_id
           AND vi.numero_version = (SELECT MAX(x.numero_version) FROM version_informe x WHERE x.informe_id = i.informe_id)
         WHERE i.ciclo_id IN (?) AND i.numero = 1`,
        [ciclos.map((c) => String(c.id))],
      ),
      tipos.has('RECORDATORIO')
        ? this.ds.query(
            // enviado_en se guarda en UTC; el margen de un día cubre la diferencia con la Ciudad de México.
            `SELECT clave, licenciatura_id, enviado_en FROM recordatorio_enviado
             WHERE licenciatura_id IN (?) AND enviado_en >= ? AND enviado_en < DATE_ADD(?, INTERVAL 2 DAY)`,
            [[...new Set(ciclos.map((c) => String(c.licenciatura_id)))], desde, hasta],
          )
        : Promise.resolve([]),
    ]);

    // Numeración del plan ("Recomendación N"): orden de indicador y recomendación dentro de cada versión.
    const numeroDe = new Map<string, number>();
    const contador = new Map<string, number>();
    for (const r of recs) {
      const n = (contador.get(String(r.version_id)) ?? 0) + 1;
      contador.set(String(r.version_id), n);
      numeroDe.set(String(r.id), n);
    }
    const recPorId = new Map(recs.map((r) => [String(r.id), r]));
    const metaPorId = new Map(metas.map((m) => [String(m.id), m]));
    const cicloPorVersion = new Map(ciclos.filter((c) => c.version_id !== null).map((c) => [String(c.version_id), c]));
    const enlaces = this.enlaces(admin);

    const eventos: EventoCalendario[] = [];
    const agregar = (tipo: TipoEvento, evento: Omit<EventoCalendario, 'tipo'>) => {
      if (tipos.has(tipo) && evento.fecha >= desde && evento.fecha <= hasta && coincideArea(evento.area, filtros.area)) eventos.push({ tipo, ...evento });
    };
    const deCiclo = (c: FilaCiclo) => ({ licenciaturaId: String(c.licenciatura_id), licenciatura: c.licenciatura, cicloId: String(c.id), ciclo: c.nombre });

    for (const r of recs) {
      const c = cicloPorVersion.get(String(r.version_id));
      if (!c) continue;
      const numero = numeroDe.get(String(r.id)) ?? null;
      const avance = avances.get(String(r.id)) ?? 0;
      const fechaCumplimiento = dia(r.fecha);
      if (fechaCumplimiento) {
        agregar('CUMPLIMIENTO', {
          id: `CUMPLIMIENTO-${r.id}`,
          fecha: fechaCumplimiento,
          estado: estadoCumplimiento(fechaCumplimiento, avance, hoy),
          titulo: `Fecha de cumplimiento · Recomendación ${numero}`,
          detalle: `${corto(r.descripcion)} · Avance actual ${avance} %`,
          ...deCiclo(c),
          area: r.area,
          numero,
          enlace: enlaces.plan(String(r.version_id)),
        });
      }
      for (const m of metas.filter((x) => String(x.rec) === String(r.id))) {
        const fecha = dia(m.fecha);
        if (!fecha) continue;
        const esperado = m.porcentaje === null ? null : Number(m.porcentaje);
        agregar('META', {
          id: `META-${m.id}`,
          fecha,
          estado: estadoMeta(fecha, esperado, avance, hoy),
          titulo: `Meta de la recomendación ${numero}${esperado !== null ? ` · ${esperado} % esperado` : ''}`,
          detalle: `${corto(m.descripcion)} · Avance actual ${avance} %`,
          ...deCiclo(c),
          area: r.area,
          numero,
          enlace: enlaces.metas(String(r.version_id)),
        });
      }
    }

    for (const c of ciclos) {
      const inicio = dia(c.vigencia_inicio) as string;
      const fin = dia(c.vigencia_fin) as string;
      for (const p of periodosEntre(desde, hasta, inicio, fin)) {
        const informe = informes.find((i) => String(i.ciclo_id) === String(c.id) && dia(i.fecha_corte) === p.fechaCorte) ?? null;
        const estado = estadoEntrega(p.fechaCorte, informe?.estado ?? null, hoy);
        agregar('ENTREGA', {
          id: `ENTREGA-${c.id}-${p.nombre}`,
          fecha: p.fechaCorte,
          estado,
          titulo: `Entrega del informe ${p.nombre}`,
          detalle: estado === 'ENTREGADA' ? `Informe ${informe?.estado === 'APROBADO' ? 'validado' : 'enviado a revisión'}` : informe ? 'Informe iniciado, aún sin enviar' : 'Informe aún no iniciado',
          ...deCiclo(c),
          area: null,
          numero: null,
          enlace: informe?.version_id ? enlaces.informe(String(informe.version_id)) : enlaces.informes,
        });
      }
      const fechaCiclo = (id: string, fecha: string, titulo: string) =>
        agregar('CICLO', { id, fecha, estado: 'INFORMATIVO', titulo, detalle: `Ciclo ${c.nombre} de ${c.licenciatura}`, ...deCiclo(c), area: null, numero: null, enlace: enlaces.ciclo });
      fechaCiclo(`CICLO-INICIO-${c.id}`, inicio, 'Inicia la vigencia del ciclo');
      fechaCiclo(`CICLO-FIN-${c.id}`, fin, 'Termina la vigencia del ciclo: se cierra la captura');
    }

    for (const r of recordatorios) {
      const clave = leerClaveRecordatorio(r.clave);
      if (!clave) continue;
      const rec = clave.tipo === 'REZAGO' ? recPorId.get(String(metaPorId.get(clave.id)?.rec)) : recPorId.get(clave.id);
      const c = rec ? cicloPorVersion.get(String(rec.version_id)) : undefined;
      if (!rec || !c) continue;
      const numero = numeroDe.get(String(rec.id)) ?? null;
      agregar('RECORDATORIO', {
        id: `RECORDATORIO-${r.clave}`,
        fecha: hoyEnMexico(new Date(r.enviado_en)),
        estado: 'INFORMATIVO',
        titulo: TITULO_RECORDATORIO[clave.tipo],
        detalle: `Recomendación ${numero}: ${corto(rec.descripcion)}`,
        ...deCiclo(c),
        area: rec.area,
        numero,
        enlace: enlaces.avance,
      });
    }

    const areas = [...new Set(recs.flatMap((r) => separarAreas(r.area)))].sort((a, b) => a.localeCompare(b, 'es'));
    return {
      desde,
      hasta,
      hoy,
      eventos: ordenarEventos(eventos),
      ciclos: ciclos.map((c) => ({ id: String(c.id), nombre: c.nombre, licenciatura: c.licenciatura })),
      areas,
    };
  }

  /** Cada evento lleva a la pantalla donde se atiende: la de Administración o la de la coordinación. */
  private enlaces(admin: boolean): Enlaces {
    return admin
      ? {
          plan: (versionId: string) => `/admin/planes/${versionId}`,
          metas: (versionId: string) => `/admin/planes/${versionId}`,
          informe: (versionInformeId: string) => `/admin/informes/${versionInformeId}`,
          informes: '/admin/informes',
          avance: '/admin/informes',
          ciclo: '/admin/ciclos',
        }
      : {
          plan: () => '/licenciatura/plan',
          metas: () => '/licenciatura/metas',
          informe: () => '/licenciatura/informe',
          informes: '/licenciatura/informe',
          avance: '/licenciatura/informe',
          ciclo: '/licenciatura/dashboard',
        };
  }
}

@ApiTags('Calendario')
@ApiBearerAuth()
@Controller('calendario')
export class CalendarioController {
  constructor(private readonly servicio: CalendarioService) {}

  @Get()
  @Roles(Rol.ADMINISTRADOR, Rol.CAPTURA, Rol.AUXILIAR)
  consultar(@UsuarioActual() usuario: UsuarioToken, @Query() filtros: FiltroCalendarioDto) {
    return this.servicio.consultar(usuario, filtros);
  }
}

@Module({
  controllers: [CalendarioController],
  providers: [CalendarioService],
})
export class CalendarioModule {}
