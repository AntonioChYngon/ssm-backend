// HU-07 · Conversión automática de evidencias (.docx, .xlsx, .pptx) a PDF con LibreOffice (Plan A).
// Una conversión a la vez: LibreOffice no maneja bien varias instancias simultáneas. Cada llamada usa un perfil
// temporal propio y se cancela a los 120 s. Si LibreOffice no está instalado (equipos Windows en desarrollo),
// lanza ConversionNoDisponible y el servicio responde 503 para que la interfaz ofrezca el enlace (Plan B).
// El Containerfile ya instala LibreOffice; en local se configura con SOFFICE_BIN.
import { Logger, Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type EstadoServicio, LIMITE_REVISION_MS, mensajeSeguro } from '../sistema/reglas';

export class ConversionNoDisponible extends Error {}

export abstract class ConversorPdf {
  /** Recibe el archivo original y su extensión (.docx, .xlsx, .pptx) y devuelve el PDF. */
  abstract convertir(contenido: Buffer, extension: '.docx' | '.xlsx' | '.pptx'): Promise<Buffer>;

  /** Panel técnico (D21). Los conversores de prueba no necesitan implementarlo. */
  async verificar(): Promise<EstadoServicio & { version: string | null }> {
    return { estado: 'SIN_CONFIGURAR', detalle: 'Este conversor no informa su estado.', version: null };
  }
}

/** Primera línea de `soffice --version` (p. ej. "LibreOffice 7.6.4.1 …"). */
const versionLibreOffice = (binario: string, limiteMs: number) =>
  new Promise<string>((resolver, rechazar) => {
    execFile(binario, ['--version'], { timeout: limiteMs, windowsHide: true }, (error, salida) => {
      if (error) return rechazar(error);
      resolver(String(salida).split(/\r?\n/)[0]?.trim() ?? '');
    });
  });

export const LIMITE_CONVERSION_MS = 120_000;

export type EjecutarLibreOffice = (binario: string, argumentos: string[], limiteMs: number) => Promise<void>;

const ejecutarLibreOffice: EjecutarLibreOffice = (binario, argumentos, limiteMs) =>
  new Promise<void>((resolver, rechazar) => {
    execFile(binario, argumentos, { timeout: limiteMs, windowsHide: true }, (error, _salida, errorSalida) => {
      if (!error) return resolver();
      const detalle = String(errorSalida ?? '').trim();
      if (detalle) error.message = `${error.message}. ${detalle}`;
      rechazar(error);
    });
  });

/**
 * SOFFICE_BIN sigue teniendo prioridad, pero se prueban también los nombres habituales y las rutas
 * de instalación de Windows. Así funciona dentro del contenedor y en los equipos de desarrollo.
 */
export const binariosLibreOffice = (configurado: string): string[] => {
  const candidatos = [
    configurado.trim(),
    'soffice',
    'libreoffice',
    process.env.ProgramFiles ? join(process.env.ProgramFiles, 'LibreOffice', 'program', 'soffice.exe') : '',
    process.env['ProgramFiles(x86)'] ? join(process.env['ProgramFiles(x86)'], 'LibreOffice', 'program', 'soffice.exe') : '',
  ];
  return [...new Set(candidatos.filter(Boolean))];
};

export class ConversorLibreOffice extends ConversorPdf {
  private readonly logger = new Logger(ConversorLibreOffice.name);
  /** Cola: cada conversión espera a que termine la anterior. */
  private cola: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly binario: string,
    private readonly limiteMs = LIMITE_CONVERSION_MS,
    private readonly ejecutarBinario: EjecutarLibreOffice = ejecutarLibreOffice,
  ) {
    super();
  }

  convertir(contenido: Buffer, extension: '.docx' | '.xlsx' | '.pptx'): Promise<Buffer> {
    const tarea = this.cola.then(() => this.ejecutar(contenido, extension));
    this.cola = tarea.catch(() => undefined);
    return tarea;
  }

  private async ejecutar(contenido: Buffer, extension: string): Promise<Buffer> {
    const dir = await mkdtemp(join(tmpdir(), 'ssm-pdf-'));
    try {
      const entrada = join(dir, `entrada${extension}`);
      await writeFile(entrada, contenido);
      const perfilDir = join(dir, 'perfil');
      await mkdir(perfilDir, { recursive: true });
      const perfil = pathToFileURL(perfilDir).href;
      const argumentos = [
        `-env:UserInstallation=${perfil}`,
        '--headless',
        '--nologo',
        '--nodefault',
        '--nolockcheck',
        '--nofirststartwizard',
        '--norestore',
        '--convert-to',
        'pdf',
        '--outdir',
        dir,
        entrada,
      ];
      await this.convertirConLibreOffice(argumentos);
      const pdf = await readFile(join(dir, 'entrada.pdf')).catch(() => {
        throw new ConversionNoDisponible('LibreOffice no generó el PDF.');
      });
      if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new ConversionNoDisponible('El resultado de la conversión no es un PDF.');
      return pdf;
    } catch (error) {
      this.logger.warn(`Conversión a PDF fallida: ${(error as Error).message}`);
      throw error;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Panel técnico (D21): busca LibreOffice igual que al convertir y pide su versión, sin convertir nada. */
  async verificar(): Promise<EstadoServicio & { version: string | null }> {
    const inicio = Date.now();
    let ultimo: unknown = null;
    for (const candidato of binariosLibreOffice(this.binario)) {
      try {
        // La versión solo dice "LibreOffice x.y.z": se quita lo que venga después (hash de compilación).
        const version = (await versionLibreOffice(candidato, LIMITE_REVISION_MS)).split(' ').slice(0, 2).join(' ') || null;
        return { estado: 'OK', detalle: 'LibreOffice está instalado: .docx, .xlsx y .pptx se convierten a PDF.', version, ms: Date.now() - inicio };
      } catch (error) {
        ultimo = error;
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break;
      }
    }
    const noInstalado = (ultimo as NodeJS.ErrnoException | null)?.code === 'ENOENT';
    return {
      estado: 'ADVERTENCIA',
      detalle: noInstalado
        ? 'LibreOffice no está instalado: solo se aceptan evidencias en PDF o como enlace.'
        : `LibreOffice no respondió: ${mensajeSeguro(ultimo)}. Las evidencias de Office no se podrán convertir.`,
      version: null,
      ms: Date.now() - inicio,
    };
  }

  private async convertirConLibreOffice(argumentos: string[]): Promise<void> {
    const candidatos = binariosLibreOffice(this.binario);
    for (const [indice, candidato] of candidatos.entries()) {
      try {
        await this.ejecutarBinario(candidato, argumentos, this.limiteMs);
        return;
      } catch (error) {
        const proceso = error as NodeJS.ErrnoException & { killed?: boolean };
        if (proceso.code === 'ENOENT' && indice < candidatos.length - 1) continue;
        if (proceso.code === 'ENOENT') throw new ConversionNoDisponible('LibreOffice no está instalado en el servidor.');
        if (proceso.killed) throw new ConversionNoDisponible('La conversión tardó demasiado.');
        throw new ConversionNoDisponible(`LibreOffice no pudo convertir el archivo: ${proceso.message}`);
      }
    }
    throw new ConversionNoDisponible('LibreOffice no está instalado en el servidor.');
  }
}

export const conversorPdf: Provider = {
  provide: ConversorPdf,
  inject: [ConfigService],
  useFactory: (config: ConfigService): ConversorPdf => new ConversorLibreOffice(config.get<string>('SOFFICE_BIN', 'soffice')),
};
