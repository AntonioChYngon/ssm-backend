// Proveedor "drive" de las carpetas de evidencias (D18). Guarda las carpetas y los PDF en el Google Drive de una cuenta
// (la del equipo en pruebas, la institucional en producción) con la API REST de Drive v3, sin dependencias nuevas.
// - Autorización OAuth de la propia cuenta con un refresh token (npm run drive:autorizar). No se usa una cuenta de
//   servicio: Google ya no les da espacio propio en Drive personal, así que no podrían guardar archivos.
// - Alcance drive.file: el sistema solo ve y toca lo que él mismo creó; no puede leer nada más de la cuenta.
// - Todo vive bajo una carpeta raíz (DRIVE_CARPETA_RAIZ) y repite la ruta lógica de siempre:
//   <raíz>/Evidencias/[Licenciatura]/[Ciclo]/Informe-…/Rec-01/<uuid>.pdf. En la base se guarda esa misma ruta, así que
//   cambiar de proveedor no toca los datos (npm run drive:sincronizar sube lo que ya estaba en disco).
// - Igual que el proveedor local, nunca borra ni sobrescribe.
import { Logger } from '@nestjs/common';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { conLimite, type EstadoServicio } from '../sistema/reglas';
import { type ArchivoGuardado, ArchivoNoEncontrado, type CarpetaCiclo, ProveedorCarpetas } from './carpetas';

const URL_TOKEN = 'https://oauth2.googleapis.com/token';
const URL_API = 'https://www.googleapis.com/drive/v3/files';
const URL_SUBIDA = 'https://www.googleapis.com/upload/drive/v3/files';
const TIPO_CARPETA = 'application/vnd.google-apps.folder';
export const ALCANCE_DRIVE = 'https://www.googleapis.com/auth/drive.file';

export type CredencialesDrive = { clientId: string; clientSecret: string; refreshToken: string };
type ElementoDrive = { id: string; webViewLink?: string; size?: string };
type Fetch = typeof fetch;

/** Respuesta de Drive que no es 2xx. Lleva el estado HTTP y el texto de Google para el log. */
export class ErrorDrive extends Error {
  constructor(
    mensaje: string,
    readonly estado: number,
  ) {
    super(mensaje);
  }
}

/** Comillas y diagonales invertidas escapadas para la consulta `q` de Drive. */
export const textoConsulta = (texto: string) => texto.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const MIME_POR_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const tipoDe = (nombre: string) => MIME_POR_EXTENSION[nombre.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

/** Llamadas a la API de Drive con un access token que se renueva solo. */
export class ClienteDrive {
  private token: { valor: string; vence: number } | null = null;

  constructor(
    private readonly credenciales: CredencialesDrive,
    private readonly pedirHttp: Fetch = fetch,
  ) {}

  private async accesoVigente(renovar = false): Promise<string> {
    if (!renovar && this.token && this.token.vence > Date.now() + 60_000) return this.token.valor;
    const respuesta = await this.pedirHttp(URL_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: this.credenciales.clientId,
        client_secret: this.credenciales.clientSecret,
        refresh_token: this.credenciales.refreshToken,
      }),
    });
    if (!respuesta.ok) {
      throw new ErrorDrive(`Google rechazó el refresh token de Drive (${respuesta.status}): ${await respuesta.text()}. Vuelve a correr npm run drive:autorizar.`, respuesta.status);
    }
    const datos = (await respuesta.json()) as { access_token: string; expires_in: number };
    this.token = { valor: datos.access_token, vence: Date.now() + datos.expires_in * 1000 };
    return this.token.valor;
  }

  /** Petición autenticada. Si Google responde 401 (token revocado o vencido antes de tiempo) renueva una vez. */
  async pedir(url: string, opciones: RequestInit = {}, reintento = true): Promise<Response> {
    const token = await this.accesoVigente(!reintento);
    const respuesta = await this.pedirHttp(url, { ...opciones, headers: { ...(opciones.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
    if (respuesta.status === 401 && reintento) return this.pedir(url, opciones, false);
    if (!respuesta.ok) throw new ErrorDrive(`Drive respondió ${respuesta.status} en ${url.split('?')[0]}: ${await respuesta.text()}`, respuesta.status);
    return respuesta;
  }

  /** Primer elemento con ese nombre dentro de la carpeta `padre` ('root' = Mi unidad). */
  async buscar(nombre: string, padre: string, carpeta: boolean): Promise<ElementoDrive | null> {
    const q = [
      `name = '${textoConsulta(nombre)}'`,
      `'${textoConsulta(padre)}' in parents`,
      'trashed = false',
      carpeta ? `mimeType = '${TIPO_CARPETA}'` : `mimeType != '${TIPO_CARPETA}'`,
    ].join(' and ');
    const parametros = new URLSearchParams({ q, fields: 'files(id,webViewLink,size)', pageSize: '1', spaces: 'drive' });
    const respuesta = await this.pedir(`${URL_API}?${parametros}`);
    const { files } = (await respuesta.json()) as { files: ElementoDrive[] };
    return files[0] ?? null;
  }

  async crearCarpeta(nombre: string, padre: string): Promise<ElementoDrive> {
    const respuesta = await this.pedir(`${URL_API}?fields=id,webViewLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: nombre, mimeType: TIPO_CARPETA, parents: [padre] }),
    });
    return (await respuesta.json()) as ElementoDrive;
  }

  /** Subida reanudable en dos pasos: sirve para cualquier tamaño (las evidencias llegan a EVIDENCIA_MAX_MB). */
  async subir(nombre: string, padre: string, contenido: Buffer): Promise<ElementoDrive> {
    const tipo = tipoDe(nombre);
    const inicio = await this.pedir(`${URL_SUBIDA}?uploadType=resumable&fields=id,webViewLink,size`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': tipo, 'X-Upload-Content-Length': String(contenido.length) },
      body: JSON.stringify({ name: nombre, parents: [padre] }),
    });
    const sesion = inicio.headers.get('location');
    if (!sesion) throw new ErrorDrive('Drive no devolvió la dirección de la subida.', 500);
    const subida = await this.pedir(sesion, { method: 'PUT', headers: { 'Content-Type': tipo }, body: new Uint8Array(contenido) });
    return (await subida.json()) as ElementoDrive;
  }

  async descargar(id: string): Promise<Response> {
    return this.pedir(`${URL_API}/${encodeURIComponent(id)}?alt=media`);
  }
}

export class CarpetasDrive extends ProveedorCarpetas {
  private readonly logger = new Logger(CarpetasDrive.name);
  /** Carpetas ya resueltas, por ruta ("Evidencias/Derecho/2024-2029"). '' es la raíz. */
  private readonly carpetas = new Map<string, Promise<ElementoDrive>>();

  constructor(
    private readonly cliente: ClienteDrive,
    private readonly nombreRaiz: string,
  ) {
    super();
  }

  async asegurar(segmentos: string[]): Promise<CarpetaCiclo> {
    const carpeta = await this.carpeta(segmentos);
    this.logger.log(`Carpeta de evidencias lista en Drive: ${segmentos.join('/')}`);
    return { ruta: `/${segmentos.join('/')}`, url: carpeta.webViewLink ?? null };
  }

  async guardar(segmentos: string[], nombre: string, contenido: Buffer): Promise<ArchivoGuardado> {
    if (!/^[\w.-]+$/.test(nombre)) throw new Error('Nombre de archivo no permitido.');
    const archivo = await this.escribir(segmentos, nombre, contenido);
    return { ubicacion: `/${[...segmentos, nombre].join('/')}`, url: archivo.webViewLink ?? null };
  }

  async abrir(ubicacion: string) {
    const archivo = await this.localizar(ubicacion);
    if (!archivo) throw new ArchivoNoEncontrado(`No existe el archivo ${ubicacion} en Drive.`);
    const respuesta = await this.cliente.descargar(archivo.id);
    if (!respuesta.body) throw new ArchivoNoEncontrado(`Drive no entregó el contenido de ${ubicacion}.`);
    return { contenido: Readable.fromWeb(respuesta.body as unknown as WebReadableStream), tamano: Number(archivo.size ?? 0) };
  }

  /** Panel técnico (D21): renueva el acceso y busca la carpeta raíz, sin crearla. */
  async verificar(): Promise<EstadoServicio> {
    const inicio = Date.now();
    try {
      const raiz = await conLimite(this.cliente.buscar(this.nombreRaiz, 'root', true));
      return raiz
        ? { estado: 'OK', detalle: 'Google Drive conectado y la carpeta raíz existe.', ms: Date.now() - inicio }
        : { estado: 'ADVERTENCIA', detalle: 'Google Drive conectado; la carpeta raíz se creará con el primer ciclo o evidencia.', ms: Date.now() - inicio };
    } catch (error) {
      const estado = error instanceof ErrorDrive ? error.estado : 0;
      const detalle = estado === 400 || estado === 401
        ? 'Google rechazó el permiso de Drive: vuelve a correr npm run drive:autorizar.'
        : 'No se pudo conectar con Google Drive.';
      return { estado: 'ERROR', detalle, ms: Date.now() - inicio };
    }
  }

  /** ¿Ya está ese archivo en Drive? (seed y drive:sincronizar). */
  async existe(ubicacion: string): Promise<boolean> {
    return (await this.localizar(ubicacion)) !== null;
  }

  /** Sube un archivo a una ruta lógica completa, p. ej. la de una evidencia que estaba en disco (drive:sincronizar). */
  async escribirEn(ubicacion: string, contenido: Buffer): Promise<ArchivoGuardado> {
    const segmentos = ubicacion.split('/').filter(Boolean);
    const nombre = segmentos.pop();
    if (!nombre) throw new Error(`Ubicación sin nombre de archivo: ${ubicacion}`);
    const archivo = await this.escribir(segmentos, nombre, contenido);
    return { ubicacion: `/${[...segmentos, nombre].join('/')}`, url: archivo.webViewLink ?? null };
  }

  // ---------- Pasos internos ----------

  private async escribir(segmentos: string[], nombre: string, contenido: Buffer) {
    const carpeta = await this.carpeta(segmentos);
    // Igual que el proveedor local ('wx'): nunca sobrescribe.
    if (await this.cliente.buscar(nombre, carpeta.id, false)) throw new Error(`Ya existe ${nombre} en ${segmentos.join('/')}.`);
    return this.cliente.subir(nombre, carpeta.id, contenido);
  }

  /** Archivo de una ruta lógica, sin crear nada; null si falta la carpeta o el archivo. */
  private async localizar(ubicacion: string): Promise<ElementoDrive | null> {
    const segmentos = ubicacion.split('/').filter(Boolean);
    const nombre = segmentos.pop();
    if (!nombre) return null;
    let padre = await this.carpeta([]);
    for (const segmento of segmentos) {
      const hija = await this.cliente.buscar(segmento, padre.id, true);
      if (!hija) return null;
      padre = hija;
    }
    return this.cliente.buscar(nombre, padre.id, false);
  }

  /**
   * Carpeta de una ruta, creando lo que falte. Cada ruta se resuelve una sola vez por proceso (también si llegan
   * dos peticiones a la vez), así no se crean carpetas duplicadas con el mismo nombre.
   */
  private carpeta(segmentos: string[]): Promise<ElementoDrive> {
    const clave = segmentos.join('/');
    const conocida = this.carpetas.get(clave);
    if (conocida) return conocida;
    const pendiente = (async () => {
      const padre = segmentos.length ? (await this.carpeta(segmentos.slice(0, -1))).id : 'root';
      const nombre = segmentos.length ? segmentos[segmentos.length - 1] : this.nombreRaiz;
      return (await this.cliente.buscar(nombre, padre, true)) ?? (await this.cliente.crearCarpeta(nombre, padre));
    })();
    // Si falla (p. ej. sin red), se olvida para reintentar en la siguiente petición.
    pendiente.catch(() => this.carpetas.delete(clave));
    this.carpetas.set(clave, pendiente);
    return pendiente;
  }
}

/** Lee la configuración de Drive del entorno; lanza un error claro si falta algo. */
export const credencialesDrive = (leer: (clave: string) => string | undefined): CredencialesDrive => {
  const faltan = ['DRIVE_CLIENT_ID', 'DRIVE_CLIENT_SECRET', 'DRIVE_REFRESH_TOKEN'].filter((clave) => !leer(clave)?.trim());
  if (faltan.length) throw new Error(`CARPETAS_PROVEEDOR=drive necesita ${faltan.join(', ')} en el .env (ver npm run drive:autorizar).`);
  return { clientId: leer('DRIVE_CLIENT_ID')!.trim(), clientSecret: leer('DRIVE_CLIENT_SECRET')!.trim(), refreshToken: leer('DRIVE_REFRESH_TOKEN')!.trim() };
};

export const crearCarpetasDrive = (leer: (clave: string) => string | undefined, pedirHttp: Fetch = fetch) =>
  new CarpetasDrive(new ClienteDrive(credencialesDrive(leer), pedirHttp), leer('DRIVE_CARPETA_RAIZ')?.trim() || 'SSM');
