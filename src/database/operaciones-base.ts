// D22 · Operaciones de la herramienta de base de datos: respaldar, restaurar y regresar al estado inicial.
// Las usan `npm run base` (menú) y `npm run respaldo`. Trabajan siempre sobre la base de DB_NAME del .env.
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { DataSource } from 'typeorm';
import { guardarMarca } from '../common/marcas';
import { ajusteDominios, baseDelRespaldo, carpetaApartada, esNombreBaseValido, esquemaParaBase, nombreRespaldo, respaldosDeBase } from './base-reglas';
import { contenedorDb, enContenedor, MARIADB_ROOT } from './contenedor';
import { leerDominios } from '../modules/auth/dominio';

/** Raíz del repositorio (aquí están db/ y package.json), sin importar desde dónde se llame. */
const RAIZ = resolve(__dirname, '..', '..');

export const baseConfigurada = () => {
  const base = process.env.DB_NAME ?? 'ssm';
  if (!esNombreBaseValido(base)) throw new Error('DB_NAME no es un nombre de base válido.');
  return base;
};

export const carpetaRespaldos = () => resolve(RAIZ, process.env.RESPALDOS_DIR?.trim() || 'respaldos');

export type Respaldo = { ruta: string; bytes: number; fecha: Date };

const DUMP =
  'exec mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction --routines --triggers --events --databases "$1"';

/** Deja la fecha del respaldo en marca_sistema para el panel "Estado del sistema". Nunca hace fallar el respaldo. */
const registrarMarca = async (base: string, respaldo: Respaldo) => {
  const ds = new DataSource({
    type: 'mariadb',
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: base,
  });
  try {
    await ds.initialize();
    await guardarMarca(ds, 'respaldo', { fecha: respaldo.fecha.toISOString(), base, bytes: respaldo.bytes });
    return true;
  } catch {
    return false;
  } finally {
    if (ds.isInitialized) await ds.destroy();
  }
};

/** a) Copia de seguridad de la base en RESPALDOS_DIR como <base>-AAAAMMDD-HHMMSS.sql. */
export const crearRespaldo = async (contenedor?: string): Promise<Respaldo & { marca: boolean }> => {
  const base = baseConfigurada();
  const cont = contenedor ?? (await contenedorDb());
  const carpeta = carpetaRespaldos();
  await mkdir(carpeta, { recursive: true });
  const fecha = new Date();
  const ruta = join(carpeta, nombreRespaldo(base, fecha));
  try {
    await enContenedor(cont, DUMP, [base], { destino: createWriteStream(ruta, { flags: 'wx' }) });
  } catch (error) {
    await rm(ruta, { force: true });
    throw error;
  }
  const { size } = await stat(ruta);
  if (size === 0) {
    await rm(ruta, { force: true });
    throw new Error('El respaldo quedó vacío.');
  }
  const respaldo = { ruta, bytes: size, fecha };
  return { ...respaldo, marca: await registrarMarca(base, respaldo) };
};

/** Respaldos de la base configurada, del más reciente al más antiguo. */
export const listarRespaldos = async (): Promise<Respaldo[]> => {
  const carpeta = carpetaRespaldos();
  const archivos = await readdir(carpeta).catch(() => [] as string[]);
  return Promise.all(
    respaldosDeBase(archivos, baseConfigurada()).map(async ({ archivo, fecha }) => {
      const ruta = join(carpeta, archivo);
      return { ruta, fecha, bytes: (await stat(ruta)).size };
    }),
  );
};

/** Una ruta escrita por la persona: absoluta, o relativa a la carpeta de respaldos, al repositorio o a la carpeta actual. */
export const resolverArchivo = async (ruta: string) => {
  const limpia = ruta.trim().replace(/^"|"$/g, '');
  const candidatos = isAbsolute(limpia) ? [limpia] : [join(carpetaRespaldos(), limpia), resolve(RAIZ, limpia), resolve(limpia)];
  for (const candidato of candidatos) {
    if (await access(candidato).then(() => true, () => false)) return candidato;
  }
  throw new Error(`No encontré el archivo ${limpia}.`);
};

/** Lee el inicio del respaldo y comprueba que sea de la base configurada. */
export const validarRespaldo = async (ruta: string) => {
  const base = baseConfigurada();
  const archivo = await open(ruta, 'r');
  try {
    const { buffer, bytesRead } = await archivo.read(Buffer.alloc(64 * 1024), 0, 64 * 1024, 0);
    const deBase = baseDelRespaldo(buffer.subarray(0, bytesRead).toString('utf8'));
    if (!deBase) throw new Error('El archivo no dice a qué base pertenece. Solo se cargan respaldos hechos con npm run base o npm run respaldo.');
    if (deBase !== base) throw new Error(`Ese respaldo es de la base ${deBase} y el .env apunta a ${base}. No se mezclan bases.`);
  } finally {
    await archivo.close();
  }
};

/** SQL que primero borra la base y luego la vuelve a crear con `contenido` (texto o archivo). */
const borrarYCargar = (base: string, contenido: string | (() => Readable)) =>
  Readable.from(
    (async function* () {
      yield Buffer.from(`DROP DATABASE IF EXISTS \`${base}\`;\n`);
      if (typeof contenido === 'string') yield Buffer.from(contenido);
      else for await (const parte of contenido()) yield parte as Buffer;
    })(),
  );

/** Respaldo de seguridad antes de borrar. Si la base ni siquiera existe, no hay nada que respaldar. */
const respaldoPrevio = async (contenedor: string) => {
  try {
    return await crearRespaldo(contenedor);
  } catch (error) {
    if (/Unknown database|1049/i.test((error as Error).message)) return null;
    throw new Error(`No se pudo hacer el respaldo de seguridad previo, así que no se borró nada. ${(error as Error).message}`);
  }
};

/** b) Borra la base y la carga desde un respaldo. Antes guarda un respaldo del estado actual. */
export const restaurarRespaldo = async (ruta: string) => {
  const base = baseConfigurada();
  await validarRespaldo(ruta);
  const contenedor = await contenedorDb();
  const previo = await respaldoPrevio(contenedor);
  await enContenedor(contenedor, MARIADB_ROOT, [], { entrada: borrarYCargar(base, () => createReadStream(ruta)) });
  return { previo };
};

/** Migraciones de db/migraciones, de la más reciente a la más antigua. */
export const listarMigraciones = async () =>
  (await readdir(join(RAIZ, 'db', 'migraciones')).catch(() => [] as string[]))
    .filter((archivo) => archivo.toLowerCase().endsWith('.sql'))
    .sort()
    .reverse()
    .map((archivo) => join(RAIZ, 'db', 'migraciones', archivo));

/**
 * d) Aplica un script de migración a la base del .env, como root y dentro del contenedor. Antes guarda una copia.
 * Se niega si el script cambia de base o la borra: una migración solo modifica tablas de la base en uso.
 */
export const validarMigracion = async (ruta: string) => {
  if (!ruta.toLowerCase().endsWith('.sql')) throw new Error('La migración debe ser un archivo .sql.');
  const sql = await readFile(ruta, 'utf8');
  const sinComentarios = sql.replace(/^\s*--.*$/gm, '');
  if (/^\s*(USE\s|CREATE\s+DATABASE|DROP\s+DATABASE)/im.test(sinComentarios)) {
    throw new Error('Ese archivo cambia de base o la borra (USE, CREATE DATABASE o DROP DATABASE). No parece una migración.');
  }
  return sql;
};

export const aplicarMigracion = async (ruta: string) => {
  const base = baseConfigurada();
  const sql = await validarMigracion(ruta);
  const contenedor = await contenedorDb();
  const previo = await respaldoPrevio(contenedor);
  await enContenedor(contenedor, `${MARIADB_ROOT} "$1"`, [base], { entrada: sql });
  return { previo };
};

/** Corre otro script del proyecto (seed, cuentas) con el mismo Node y ts-node, mostrando su salida. */
const correrScript = (archivo: string, args: string[] = []) =>
  new Promise<void>((resolver, rechazar) => {
    const proceso = spawn(process.execPath, ['-r', 'ts-node/register', join('src', 'database', archivo), ...args], {
      cwd: RAIZ,
      stdio: 'inherit',
      windowsHide: true,
    });
    proceso.on('error', rechazar);
    proceso.on('close', (codigo) => (codigo === 0 ? resolver() : rechazar(new Error(`${archivo} terminó con código ${codigo}.`))));
  });

/** Carpeta local de evidencias, o null si se usa el proveedor de Google Drive (D18) o la carpeta no existe o está vacía. */
export const carpetaEvidenciasConArchivos = async () => {
  if ((process.env.CARPETAS_PROVEEDOR ?? 'local') !== 'local') return null;
  const carpeta = resolve(RAIZ, process.env.CARPETAS_DIR ?? 'storage');
  const contenido = await readdir(carpeta).catch(() => null);
  return contenido && contenido.length > 0 ? carpeta : null;
};

export type OpcionesReinicio = { apartarEvidencias: boolean; cuentasJson?: string };

/**
 * c) Regresa la base a su estado inicial: respaldo de seguridad, esquema de db/ssm_mariadb.sql, evidencias apartadas,
 * seed (catálogos y cuentas del .env) y, en bases de pruebas, las cuentas del equipo.
 */
export const reiniciarBase = async (opciones: OpcionesReinicio, avisar: (texto: string) => void) => {
  const base = baseConfigurada();
  const dominios = ajusteDominios(leerDominios(process.env.DOMINIOS_PERMITIDOS));
  const esquema = esquemaParaBase(await readFile(join(RAIZ, 'db', 'ssm_mariadb.sql'), 'utf8'), base) + (dominios ?? '');
  const contenedor = await contenedorDb();

  const previo = await respaldoPrevio(contenedor);
  avisar(previo ? `✔ Respaldo de seguridad: ${previo.ruta}` : '• La base no existía: no había nada que respaldar.');

  await enContenedor(contenedor, MARIADB_ROOT, [], { entrada: borrarYCargar(base, esquema) });
  avisar(`✔ Base ${base} creada de nuevo con el esquema actual (db/ssm_mariadb.sql).`);
  if (dominios) avisar(`✔ Correos aceptados por la base: ${leerDominios(process.env.DOMINIOS_PERMITIDOS).join(', ')} (DOMINIOS_PERMITIDOS).`);

  let apartada: string | null = null;
  const evidencias = opciones.apartarEvidencias ? await carpetaEvidenciasConArchivos() : null;
  if (evidencias) {
    apartada = carpetaApartada(evidencias, previo?.fecha ?? new Date());
    try {
      await rename(evidencias, apartada);
      await mkdir(evidencias, { recursive: true });
      avisar(`✔ Evidencias anteriores apartadas en: ${apartada}`);
    } catch (error) {
      apartada = null;
      avisar(`⚠ No se pudieron apartar las evidencias (${(error as Error).message}). Muévelas a mano: ${evidencias}`);
    }
  }

  avisar('• Cargando catálogos y cuentas iniciales (seed)…');
  await correrScript('seed.ts');

  if (opciones.cuentasJson) {
    avisar('• Creando las cuentas del equipo…');
    await correrScript('cuentas-pruebas.ts', [opciones.cuentasJson]);
  }
  return { previo, apartada };
};
