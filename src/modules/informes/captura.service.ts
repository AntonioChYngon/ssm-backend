// HU-07 · Captura del informe por la coordinación (Captura y Auxiliar): iniciar el semestre, % y observaciones,
// evidencias como enlace (Plan B), quitar evidencias y enviar a revisión (que avisa al Administrador, HU-11).
// La subida de archivos está en evidencias.service.ts. Todo se bloquea con el informe en revisión o aprobado, o con el ciclo cerrado (HU-18).
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError, Repository } from 'typeorm';
import { UsuarioToken } from '../../common/auth';
import { ultimosAvancesDetalle } from '../../common/avances';
import { EstadoVersion } from '../../common/enums';
import { AvanceRecomendacion, CicloAcreditacion, Evidencia, Informe, Meta, VersionInforme, VersionPlan } from '../../database/plan.entities';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { hoyEnMexico, validarId, verificarCicloAbierto } from '../planes/reglas';
import { ConsultaInformesService } from './consulta.service';
import type { AvanceDto, EnlaceDto, InformeDetalle } from './contrato';
import { avanceTotalPorMetas, periodoDelInforme, porcentajesDeMetas, tituloInforme, validarEnvioInforme, validarPorcentaje, validarUrlEvidencia, verificarTransicionInforme } from './reglas';
import { esConflictoDeBloqueo, MENSAJE_INFORME_CAMBIO, RevisionInformesService } from './revision.service';

/** Contexto de una edición: la versión (con informe y ciclo) y el número de la recomendación en el informe. */
export type ContextoEdicion = { version: VersionInforme; recomendacionId: string; numero: number };

const esDuplicado = (error: unknown) => error instanceof QueryFailedError && /Duplicate entry|ER_DUP_ENTRY/i.test(String((error as { message?: string }).message));

@Injectable()
export class CapturaInformesService {
  constructor(
    @InjectRepository(CicloAcreditacion) private readonly ciclos: Repository<CicloAcreditacion>,
    @InjectRepository(VersionPlan) private readonly planes: Repository<VersionPlan>,
    @InjectRepository(Informe) private readonly informes: Repository<Informe>,
    @InjectRepository(Evidencia) private readonly evidencias: Repository<Evidencia>,
    private readonly consulta: ConsultaInformesService,
    private readonly revision: RevisionInformesService,
    private readonly dataSource: DataSource,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** "Iniciar informe del semestre": crea el informe del semestre en curso; si ya existe, lo devuelve. */
  async iniciar(usuario: UsuarioToken, cicloId: string): Promise<InformeDetalle> {
    validarId(cicloId, 'el ciclo');
    const ciclo = await this.ciclos.findOneBy({ id: cicloId });
    if (!ciclo || ciclo.licenciaturaId !== usuario.licenciaturaId) throw new NotFoundException('Ciclo de acreditación no encontrado.');
    const hoy = hoyEnMexico();
    verificarCicloAbierto(ciclo, hoy);
    const periodo = periodoDelInforme(hoy, ciclo.vigenciaInicio, ciclo.vigenciaFin);
    if (!periodo) throw new ConflictException('Hoy está fuera de la vigencia del ciclo; no hay semestre que reportar.');
    const plan = await this.planes.findOne({ where: { cicloId, estado: EstadoVersion.APROBADO }, order: { numeroVersion: 'DESC' } });
    if (!plan) throw new ConflictException('Tu plan de mejora aún no está aprobado. El informe se inicia cuando la Administración lo valide.');

    // Si el semestre ya tiene informe (o informes de seguimiento, D26), se devuelve el más reciente.
    const existente = await this.consulta.informeActual(cicloId, periodo.inicio);
    if (existente) return this.detalleDeInforme(usuario, existente.id);
    let versionId: string;
    try {
      versionId = await this.dataSource.transaction(async (tx) => {
        const informe = await tx.save(
          tx.create(Informe, { cicloId, nombrePeriodo: periodo.nombre, fechaInicio: periodo.inicio, fechaFin: periodo.fin, fechaCorte: periodo.fechaCorte }),
        );
        const version = await tx.save(
          tx.create(VersionInforme, { informeId: informe.id, versionPlanId: plan.id, numeroVersion: 1, estado: EstadoVersion.BORRADOR, creadoPor: usuario.sub, enviadoEn: null, aprobadoEn: null }),
        );
        return version.id;
      });
    } catch (error) {
      // Dos personas lo iniciaron al mismo tiempo: gana la primera y la otra recibe el mismo informe.
      const otro = esDuplicado(error) ? await this.consulta.informeActual(cicloId, periodo.inicio) : null;
      if (otro) return this.detalleDeInforme(usuario, otro.id);
      throw error;
    }
    await this.auditoria.registrar(usuario, { entidad: 'version_informe', entidadId: versionId, campo: 'estado', anterior: null, nuevo: EstadoVersion.BORRADOR });
    return this.consulta.obtener(usuario, versionId);
  }

  /**
   * D26 · "Iniciar informe de seguimiento": con el último informe del semestre ya validado, crea otro en el mismo
   * semestre solo con las recomendaciones que no llegan a 100 %. Copia su último % (y el de cada meta) para que la
   * coordinación solo actualice lo que avanzó. No necesita que la Administración reabra nada.
   */
  async iniciarSeguimiento(usuario: UsuarioToken, cicloId: string): Promise<InformeDetalle> {
    validarId(cicloId, 'el ciclo');
    const ciclo = await this.ciclos.findOneBy({ id: cicloId });
    if (!ciclo || ciclo.licenciaturaId !== usuario.licenciaturaId) throw new NotFoundException('Ciclo de acreditación no encontrado.');
    const hoy = hoyEnMexico();
    verificarCicloAbierto(ciclo, hoy);
    const periodo = periodoDelInforme(hoy, ciclo.vigenciaInicio, ciclo.vigenciaFin);
    if (!periodo) throw new ConflictException('Hoy está fuera de la vigencia del ciclo; no hay semestre que reportar.');
    const actual = await this.consulta.informeActual(cicloId, periodo.inicio);
    const ultimo = actual
      ? await this.dataSource.getRepository(VersionInforme).findOne({ where: { informeId: actual.id }, order: { numeroVersion: 'DESC' }, relations: { informe: true } })
      : null;
    const { plan, pendientes, motivo } = await this.consulta.estadoSeguimiento(cicloId, true, ultimo);
    if (motivo || !plan || !actual) throw new ConflictException(motivo ?? 'Primero inicia y envía el informe del semestre.');

    const origen = await ultimosAvancesDetalle(this.dataSource, pendientes);
    let versionId: string;
    try {
      versionId = await this.dataSource.transaction(async (tx) => {
        const informe = await tx.save(
          tx.create(Informe, { cicloId, nombrePeriodo: actual.nombrePeriodo, fechaInicio: actual.fechaInicio, fechaFin: actual.fechaFin, fechaCorte: actual.fechaCorte, numero: actual.numero + 1 }),
        );
        await tx.query(`INSERT INTO informe_alcance (informe_id, recomendacion_id) VALUES ${pendientes.map(() => '(?, ?)').join(', ')}`, pendientes.flatMap((r) => [informe.id, r]));
        const version = await tx.save(
          tx.create(VersionInforme, { informeId: informe.id, versionPlanId: plan.id, numeroVersion: 1, estado: EstadoVersion.BORRADOR, creadoPor: usuario.sub, enviadoEn: null, aprobadoEn: null }),
        );
        // Punto de partida: el último % de cada pendiente y el de sus metas. Las evidencias y observaciones no se copian.
        for (const rec of pendientes) {
          const previo = origen.get(rec);
          if (!previo) continue;
          const nuevo = await tx.insert(AvanceRecomendacion, { versionInformeId: version.id, recomendacionId: rec, porcentaje: previo.porcentaje, observaciones: null, actualizadoPor: usuario.sub });
          await tx.query(
            `INSERT INTO avance_meta (avance_id, meta_id, porcentaje)
             SELECT ?, am.meta_id, am.porcentaje FROM avance_meta am JOIN meta m ON m.meta_id = am.meta_id
             WHERE am.avance_id = ? AND m.recomendacion_id = ?`,
            [String(nuevo.identifiers[0].id), previo.avanceId, rec],
          );
        }
        return version.id;
      });
    } catch (error) {
      // Dos personas lo iniciaron al mismo tiempo: gana la primera y la otra recibe el mismo informe.
      const otro = esDuplicado(error) ? await this.consulta.informeActual(cicloId, periodo.inicio) : null;
      if (otro) return this.detalleDeInforme(usuario, otro.id);
      throw error;
    }
    await this.auditoria.registrar(usuario, {
      entidad: 'version_informe',
      entidadId: versionId,
      campo: 'estado',
      anterior: null,
      nuevo: `${EstadoVersion.BORRADOR} (seguimiento ${actual.numero + 1}: ${pendientes.length} pendiente(s))`,
    });
    return this.consulta.obtener(usuario, versionId);
  }

  /**
   * Guarda el avance y las observaciones de una recomendación. D25: con metas se captura el % de cada una y el total
   * lo calcula el sistema (ponderado por lo que aporta cada meta); sin metas se escribe el total (entero de 0 a 100).
   */
  async guardarAvance(usuario: UsuarioToken, id: string, recomendacionId: string, dto: AvanceDto): Promise<InformeDetalle> {
    const ctx = await this.contexto(usuario, id, recomendacionId);
    const metas = await this.dataSource.getRepository(Meta).find({ where: { recomendacionId }, order: { orden: 'ASC' } });
    const porMeta = metas.length ? porcentajesDeMetas(metas, dto.metas, ctx.numero) : [];
    const porcentaje = metas.length ? avanceTotalPorMetas(metas, porMeta) : validarPorcentaje(dto.porcentaje);
    const observaciones = dto.observaciones?.trim() || null;
    const { anterior, metasAntes } = await this.editarConBloqueo(ctx.version, async (tx) => {
      const actual = await tx.findOneBy(AvanceRecomendacion, { versionInformeId: ctx.version.id, recomendacionId });
      let avanceId: string;
      let antes: Array<{ meta_id: string | number; porcentaje: string | number }> = [];
      if (actual) {
        avanceId = actual.id;
        antes = await tx.query('SELECT meta_id, porcentaje FROM avance_meta WHERE avance_id = ?', [actual.id]);
        // actualizado_en no es editable desde la entidad (update: false): se actualiza con la hora de la base.
        await tx.query(
          'UPDATE avance_recomendacion SET porcentaje = ?, observaciones = ?, actualizado_por = ?, actualizado_en = CURRENT_TIMESTAMP WHERE avance_id = ?',
          [porcentaje, observaciones, usuario.sub, actual.id],
        );
      } else {
        const nuevo = await tx.insert(AvanceRecomendacion, { versionInformeId: ctx.version.id, recomendacionId, porcentaje, observaciones, actualizadoPor: usuario.sub });
        avanceId = String(nuevo.identifiers[0].id);
      }
      await tx.query('DELETE FROM avance_meta WHERE avance_id = ?', [avanceId]);
      if (metas.length) {
        await tx.query(`INSERT INTO avance_meta (avance_id, meta_id, porcentaje) VALUES ${metas.map(() => '(?, ?, ?)').join(', ')}`,
          metas.flatMap((m, i) => [avanceId, m.id, porMeta[i]]));
      }
      const previos = new Map(antes.map((f) => [String(f.meta_id), Number(f.porcentaje)]));
      return { anterior: actual, metasAntes: metas.map((m) => previos.get(m.id) ?? null) };
    });
    const textoMetas = (valores: Array<number | null>) =>
      metas.length && valores.some((v) => v !== null) ? valores.map((v, i) => `Meta ${i + 1}: ${v === null ? '—' : `${v} %`}`).join('; ') : null;
    await this.auditoria.registrarCambios(usuario, {
      entidad: 'avance_recomendacion',
      entidadId: recomendacionId,
      antes: { porcentaje: anterior?.porcentaje ?? null, 'avance por meta': textoMetas(metasAntes), observaciones: anterior?.observaciones ?? null },
      despues: { porcentaje, 'avance por meta': textoMetas(porMeta), observaciones },
      sufijo: `Informe ${tituloInforme(ctx.version.informe.nombrePeriodo, ctx.version.informe.numero)}`,
    });
    return this.consulta.obtener(usuario, id);
  }

  /** Plan B de HU-07: evidencia como enlace http(s). */
  async agregarEnlace(usuario: UsuarioToken, id: string, recomendacionId: string, dto: EnlaceDto): Promise<InformeDetalle> {
    const ctx = await this.contexto(usuario, id, recomendacionId);
    const url = validarUrlEvidencia(dto.url);
    const nombre = (dto.nombre?.trim() || new URL(url).hostname).slice(0, 255);
    await this.editarConBloqueo(ctx.version, async (tx) => {
      const avance = await this.avanceRequerido(tx, ctx);
      await tx.insert(Evidencia, { avanceId: avance.id, origen: 'URL', nombreOriginal: nombre, nombreGuardado: null, ubicacion: url, urlVista: null, tipoMime: 'application/pdf', tamanoBytes: null, checksumSha256: null, cargadaPor: usuario.sub });
    });
    await this.registrarEvidencia(usuario, ctx, 'agregada', `${nombre} (${url})`);
    return this.consulta.obtener(usuario, id);
  }

  /** Quita una evidencia mientras el informe es editable. El archivo se conserva en la carpeta del ciclo (HU-18). */
  async quitarEvidencia(usuario: UsuarioToken, evidenciaId: string): Promise<InformeDetalle> {
    validarId(evidenciaId, 'la evidencia');
    const evidencia = await this.evidencias.findOne({ where: { id: evidenciaId }, relations: { avance: true } });
    if (!evidencia) throw new NotFoundException('Evidencia no encontrada.');
    const ctx = await this.contexto(usuario, evidencia.avance.versionInformeId, evidencia.avance.recomendacionId);
    await this.editarConBloqueo(ctx.version, (tx) => tx.delete(Evidencia, { id: evidenciaId }));
    await this.registrarEvidencia(usuario, ctx, 'quitada', evidencia.nombreOriginal);
    return this.consulta.obtener(usuario, ctx.version.id);
  }

  /** Enviar a revisión: todas las recomendaciones con % y evidencia en las que están al 100 %; avisa al Administrador (HU-11). */
  async enviar(usuario: UsuarioToken, id: string): Promise<InformeDetalle> {
    const version = await this.consulta.versionVisible(usuario, id);
    verificarTransicionInforme(version.estado, 'enviar');
    verificarCicloAbierto(version.informe.ciclo, hoyEnMexico());
    const detalle = await this.consulta.detalle(version);
    validarEnvioInforme(detalle.avances.map((a) => ({ numero: a.numero, porcentaje: a.porcentaje, evidencias: a.evidencias.length })));
    const r = await this.dataSource.getRepository(VersionInforme).update(
      { id: version.id, estado: version.estado },
      { estado: EstadoVersion.EN_REVISION, enviadoEn: new Date() },
    );
    if (!r.affected) throw new ConflictException(MENSAJE_INFORME_CAMBIO);
    await this.auditoria.registrar(usuario, { entidad: 'version_informe', entidadId: version.id, campo: 'estado', anterior: version.estado, nuevo: EstadoVersion.EN_REVISION });
    await this.revision.avisarEnvio(version);
    return this.consulta.obtener(usuario, id);
  }

  // ----- Compartido con evidencias.service.ts -----

  /** Versión visible y editable (estado y ciclo) y, si se pide, la recomendación del plan con su número. */
  async contexto(usuario: UsuarioToken, id: string, recomendacionId: string): Promise<ContextoEdicion> {
    const version = await this.consulta.versionVisible(usuario, id);
    verificarTransicionInforme(version.estado, 'editar');
    verificarCicloAbierto(version.informe.ciclo, hoyEnMexico());
    validarId(recomendacionId, 'la recomendación');
    const numero = await this.numeroDeRecomendacion(version.versionPlanId, recomendacionId, version.informeId);
    return { version, recomendacionId, numero };
  }

  /** Escribe dentro de una transacción que bloquea la versión y confirma que el estado no cambió mientras tanto. */
  async editarConBloqueo<T>(version: VersionInforme, escribir: (tx: EntityManager) => Promise<T>): Promise<T> {
    try {
      return await this.dataSource.transaction(async (tx) => {
        const actual = await tx.findOne(VersionInforme, { where: { id: version.id }, lock: { mode: 'pessimistic_write' } });
        if (!actual || actual.estado !== version.estado) throw new ConflictException(MENSAJE_INFORME_CAMBIO);
        return escribir(tx);
      });
    } catch (error) {
      if (esConflictoDeBloqueo(error)) throw new ConflictException(MENSAJE_INFORME_CAMBIO);
      throw error;
    }
  }

  /** La evidencia cuelga del avance: primero se captura el %. */
  async avanceRequerido(tx: EntityManager, ctx: ContextoEdicion) {
    const avance = await tx.findOneBy(AvanceRecomendacion, { versionInformeId: ctx.version.id, recomendacionId: ctx.recomendacionId });
    if (!avance) throw new BadRequestException(`Captura primero el % de avance de la recomendación ${ctx.numero} y después agrega su evidencia.`);
    return avance;
  }

  async registrarEvidencia(usuario: UsuarioToken, ctx: ContextoEdicion, accion: 'agregada' | 'quitada', descripcion: string) {
    await this.auditoria.registrar(usuario, {
      entidad: 'avance_recomendacion',
      entidadId: ctx.recomendacionId,
      campo: `evidencia ${accion} · Informe ${tituloInforme(ctx.version.informe.nombrePeriodo, ctx.version.informe.numero)}`,
      anterior: accion === 'quitada' ? descripcion.slice(0, 500) : null,
      nuevo: accion === 'agregada' ? descripcion.slice(0, 500) : null,
    });
  }

  // ----- Privados -----

  /** Número de la recomendación en el informe (orden del plan aprobado). 404 si no es de ese plan. */
  private async numeroDeRecomendacion(versionPlanId: string, recomendacionId: string, informeId?: string) {
    const filas: Array<{ id: string | number }> = await this.dataSource.query(
      `SELECT r.recomendacion_id AS id FROM recomendacion r JOIN indicador i ON i.indicador_id = r.indicador_id
       WHERE i.version_plan_id = ? ORDER BY i.orden, r.orden`,
      [versionPlanId],
    );
    const indice = filas.findIndex((f) => String(f.id) === recomendacionId);
    if (indice < 0) throw new NotFoundException('La recomendación no pertenece al plan de este informe.');
    // D26: un informe de seguimiento solo admite las recomendaciones que estaban pendientes.
    const alcance = informeId ? await this.consulta.alcanceDe(informeId) : null;
    if (alcance && !alcance.has(recomendacionId)) throw new NotFoundException('La recomendación no forma parte de este informe de seguimiento.');
    return indice + 1;
  }

  private async detalleDeInforme(usuario: UsuarioToken, informeId: string) {
    const version = await this.dataSource.getRepository(VersionInforme).findOne({ where: { informeId }, order: { numeroVersion: 'DESC' } });
    if (!version) throw new NotFoundException('Informe no encontrado.');
    return this.consulta.obtener(usuario, version.id);
  }
}
