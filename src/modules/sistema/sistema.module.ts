// Mejora 10 · Panel técnico del sistema (D21). GET /sistema/estado, solo Administración.
// Revisa en paralelo, cada una con tiempo límite y sin efectos secundarios: base de datos, correo (conecta sin enviar),
// carpeta de evidencias (sin escribir), conversor PDF (pide la versión), correos fallidos, última ejecución de
// recordatorios, último respaldo y versión. La respuesta se arma campo por campo con datos seguros: nunca lleva
// contraseñas, tokens, servidores, usuarios del SMTP ni rutas (los errores pasan por mensajeSeguro).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Roles } from '../../common/auth';
import { Rol } from '../../common/enums';
import { leerMarca } from '../../common/marcas';
import { CorreoService } from '../correo/correo.module';
import { ConversorPdf, conversorPdf } from '../informes/conversor';
import { ProveedorCarpetas, proveedorCarpetas } from '../planes/carpetas';
import {
  conLimite,
  enmascararCorreo,
  type EstadoServicio,
  estadoGeneral,
  estadoRecordatorios,
  estadoRespaldo,
  mensajeSeguro,
} from './reglas';

/** Contrato (EstadoSistema en ssm-frontend/src/lib/types.ts). */
export type EstadoSistema = {
  revisadoEn: string;
  general: 'OK' | 'ADVERTENCIA' | 'ERROR';
  baseDatos: EstadoServicio & { nombre: string; version: string | null };
  correo: EstadoServicio & { tipo: string };
  correosFallidos: EstadoServicio & {
    ultimos7Dias: number;
    total: number;
    recientes: { fecha: string; tipo: string; titulo: string; destinatario: string }[];
  };
  almacenamiento: EstadoServicio & { proveedor: string };
  conversor: EstadoServicio & { version: string | null };
  recordatorios: EstadoServicio & {
    hora: number;
    ultima: { fecha: string; ok: boolean; licenciaturas: number | null; avisosNuevos: number | null } | null;
  };
  respaldo: EstadoServicio & { ultimo: { fecha: string; base: string; megabytes: number } | null };
  version: { backend: string; commit: string | null; node: string; entorno: string; activoDesde: string };
};

type MarcaRecordatorios = { fecha: string; ok: boolean; licenciaturas?: number; avisosNuevos?: number };
type MarcaRespaldo = { fecha: string; base: string; bytes: number };

const ARRANQUE = new Date().toISOString();

const versionBackend = () => {
  try {
    return String((JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version?: string }).version ?? 'desconocida');
  } catch {
    return 'desconocida';
  }
};

@Injectable()
export class SistemaService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly correo: CorreoService,
    private readonly carpetas: ProveedorCarpetas,
    private readonly conversor: ConversorPdf,
  ) {}

  async estado(): Promise<EstadoSistema> {
    const [baseDatos, correo, correosFallidos, almacenamiento, conversor, recordatorios, respaldo] = await Promise.all([
      this.baseDatos(),
      this.correo.verificar().then((e) => ({ ...e, tipo: this.correo.tipo })),
      this.correosFallidos(),
      this.carpetas.verificar().then((e) => ({ ...e, proveedor: this.config.get<string>('CARPETAS_PROVEEDOR', 'local') === 'drive' ? 'Google Drive (API)' : 'Carpeta local' })),
      this.conversor.verificar(),
      this.recordatorios(),
      this.respaldo(),
    ]);
    return {
      revisadoEn: new Date().toISOString(),
      general: estadoGeneral([baseDatos, correo, correosFallidos, almacenamiento, conversor, recordatorios, respaldo].map((e) => e.estado)),
      baseDatos,
      correo,
      correosFallidos,
      almacenamiento,
      conversor,
      recordatorios,
      respaldo,
      version: {
        backend: versionBackend(),
        // Opcional: el commit desplegado, si quien construye la imagen lo define (APP_COMMIT).
        commit: this.config.get<string>('APP_COMMIT')?.trim().slice(0, 12) || null,
        node: process.version,
        entorno: this.config.get<string>('NODE_ENV', 'development'),
        activoDesde: ARRANQUE,
      },
    };
  }

  private async baseDatos(): Promise<EstadoSistema['baseDatos']> {
    const nombre = this.config.get<string>('DB_NAME', 'ssm');
    const inicio = Date.now();
    try {
      const [fila]: { version: string }[] = await conLimite(this.ds.query('SELECT VERSION() AS version'));
      const ms = Date.now() - inicio;
      return { estado: ms > 1000 ? 'ADVERTENCIA' : 'OK', detalle: ms > 1000 ? 'Conectada, pero responde lento.' : 'Conectada.', ms, nombre, version: fila?.version.split('-')[0] ?? null };
    } catch (error) {
      return { estado: 'ERROR', detalle: `Base de datos: ${mensajeSeguro(error)}.`, ms: Date.now() - inicio, nombre, version: null };
    }
  }

  private async correosFallidos(): Promise<EstadoSistema['correosFallidos']> {
    try {
      const [conteo]: { total: string | number; semana: string | number }[] = await conLimite(
        this.ds.query(
          `SELECT COUNT(*) AS total, COALESCE(SUM(enviada_en >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)), 0) AS semana
           FROM notificacion WHERE estado = 'FALLIDA'`,
        ),
      );
      const filas: { fecha: Date | string; tipo: string; titulo: string; correo: string }[] = await conLimite(
        this.ds.query(
          `SELECT n.enviada_en AS fecha, n.tipo, n.titulo, u.correo
           FROM notificacion n JOIN usuario u ON u.usuario_id = n.usuario_id
           WHERE n.estado = 'FALLIDA' ORDER BY n.notificacion_id DESC LIMIT 10`,
        ),
      );
      const semana = Number(conteo?.semana ?? 0);
      return {
        estado: semana > 0 ? 'ADVERTENCIA' : 'OK',
        detalle: semana > 0 ? `${semana} correos no se pudieron enviar en los últimos 7 días (el aviso dentro del sistema sí llegó).` : 'Ningún correo fallido en los últimos 7 días.',
        ultimos7Dias: semana,
        total: Number(conteo?.total ?? 0),
        recientes: filas.map((f) => ({
          fecha: f.fecha instanceof Date ? f.fecha.toISOString() : String(f.fecha),
          tipo: f.tipo,
          titulo: f.titulo,
          destinatario: enmascararCorreo(f.correo),
        })),
      };
    } catch (error) {
      return { estado: 'ERROR', detalle: `No se pudieron consultar: ${mensajeSeguro(error)}.`, ultimos7Dias: 0, total: 0, recientes: [] };
    }
  }

  private async recordatorios(): Promise<EstadoSistema['recordatorios']> {
    const activos = this.config.get('RECORDATORIOS_ACTIVOS', 'true') === 'true';
    const hora = Number(this.config.get('RECORDATORIOS_HORA', 8));
    const marca = await leerMarca<MarcaRecordatorios>(this.ds, 'recordatorios');
    const ultima = marca ? { fecha: marca.fecha, ok: marca.ok, licenciaturas: marca.licenciaturas ?? null, avisosNuevos: marca.avisosNuevos ?? null } : null;
    return { ...estadoRecordatorios(activos, ultima), hora: Number.isInteger(hora) && hora >= 0 && hora <= 23 ? hora : 8, ultima };
  }

  private async respaldo(): Promise<EstadoSistema['respaldo']> {
    const marca = await leerMarca<MarcaRespaldo>(this.ds, 'respaldo');
    const ultimo = marca ? { fecha: marca.fecha, base: marca.base, megabytes: Math.round((marca.bytes / 1_048_576) * 10) / 10 } : null;
    return { ...estadoRespaldo(ultimo?.fecha ?? null), ultimo };
  }
}

@ApiTags('Sistema')
@ApiBearerAuth()
@Controller('sistema')
export class SistemaController {
  constructor(private readonly servicio: SistemaService) {}

  @Get('estado')
  @Roles(Rol.ADMINISTRADOR)
  estado() {
    return this.servicio.estado();
  }
}

@Module({
  controllers: [SistemaController],
  // Instancias propias del proveedor de carpetas y del conversor: solo se usan para verificar.
  providers: [SistemaService, proveedorCarpetas, conversorPdf],
})
export class SistemaModule {}
