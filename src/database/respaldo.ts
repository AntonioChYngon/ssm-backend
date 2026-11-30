// D21 · Respaldo de la base de datos y marca para el panel técnico.
//   npm run respaldo
// Corre mariadb-dump DENTRO del contenedor `db` (podman compose; con Docker: CONTENEDOR_CMD=docker) y guarda el
// volcado en RESPALDOS_DIR (por defecto ./respaldos, fuera de Git) como <base>-AAAAMMDD-HHMM.sql. Respalda la base de
// DB_NAME del .env (ssm o ssm_pruebas). La contraseña de root se toma del propio contenedor: no pasa por esta consola.
// Al terminar deja la fecha y el tamaño en marca_sistema para que Administración lo vea en "Estado del sistema".
// Restaurar: podman compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD"' < respaldos/<archivo>.sql
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { guardarMarca } from '../common/marcas';

const base = process.env.DB_NAME ?? 'ssm';
const motor = process.env.CONTENEDOR_CMD?.trim() || 'podman';
const carpeta = resolve(process.env.RESPALDOS_DIR?.trim() || 'respaldos');

const dosDigitos = (n: number) => String(n).padStart(2, '0');
const sello = (d: Date) => `${d.getFullYear()}${dosDigitos(d.getMonth() + 1)}${dosDigitos(d.getDate())}-${dosDigitos(d.getHours())}${dosDigitos(d.getMinutes())}`;

/** Corre el volcado y escribe la salida en `destino`. Rechaza con el código de salida y el error de mariadb-dump. */
const volcar = (destino: string) =>
  new Promise<void>((resolver, rechazar) => {
    // El nombre de la base va como argumento ($1), nunca pegado al comando: no se puede inyectar nada.
    const proceso = spawn(
      motor,
      ['compose', 'exec', '-T', 'db', 'sh', '-c', 'exec mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction --routines --triggers --events --databases "$1"', 'sh', base],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    const salida = createWriteStream(destino, { flags: 'wx' });
    const errores: Buffer[] = [];
    proceso.stdout.pipe(salida);
    proceso.stderr.on('data', (parte: Buffer) => errores.push(parte));
    proceso.on('error', (error) => rechazar(new Error(`No se pudo ejecutar "${motor}": ${error.message}. ¿Está instalado y en el PATH?`)));
    proceso.on('close', (codigo) => {
      salida.close(() => {
        if (codigo === 0) return resolver();
        // Se quita la línea de aviso de contraseña en la línea de comandos: no es un error.
        const detalle = Buffer.concat(errores).toString().split('\n').filter((l) => l.trim() && !/password on the command line/i.test(l)).join(' ').trim();
        rechazar(new Error(`mariadb-dump terminó con código ${codigo}${detalle ? `: ${detalle}` : ''}`));
      });
    });
  });

const main = async () => {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(base)) throw new Error('DB_NAME no es un nombre de base válido.');
  await mkdir(carpeta, { recursive: true });
  const ahora = new Date();
  const destino = join(carpeta, `${base}-${sello(ahora)}.sql`);
  console.log(`Respaldando la base ${base} con ${motor} compose…`);
  try {
    await volcar(destino);
  } catch (error) {
    await rm(destino, { force: true });
    throw error;
  }
  const { size } = await stat(destino);
  if (size === 0) {
    await rm(destino, { force: true });
    throw new Error('El respaldo quedó vacío.');
  }
  console.log(`✔ Respaldo guardado: ${destino} (${(size / 1_048_576).toFixed(1)} MB)`);

  const ds = new DataSource({
    type: 'mariadb',
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: base,
  });
  await ds.initialize();
  await guardarMarca(ds, 'respaldo', { fecha: ahora.toISOString(), base, bytes: size });
  await ds.destroy();
  console.log('✔ Fecha registrada para el panel "Estado del sistema".');
};

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
