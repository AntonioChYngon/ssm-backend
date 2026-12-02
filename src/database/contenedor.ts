// D22 · Comandos de MariaDB dentro del contenedor `db` (Podman o Docker).
// Se usa `podman exec -i <contenedor>` y no `podman compose exec -T`: con podman-compose, -T no conecta la entrada
// estándar y un respaldo enviado por ahí nunca llegaría a mariadb. La contraseña de root se lee dentro del contenedor
// ($MARIADB_ROOT_PASSWORD): nunca pasa por esta consola ni por los argumentos visibles en Windows.
import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import type { Readable, Writable } from 'node:stream';

export const motorContenedores = () => process.env.CONTENEDOR_CMD?.trim() || 'podman';

type Resultado = { codigo: number | null; salida: string; errores: string };

const ejecutar = (args: string[], opciones: { entrada?: Readable | string; destino?: Writable } = {}) =>
  new Promise<Resultado>((resolver, rechazar) => {
    const motor = motorContenedores();
    const proceso = spawn(motor, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const salida: Buffer[] = [];
    const errores: Buffer[] = [];
    let terminado = false;
    const fallar = (error: Error) => {
      if (terminado) return;
      terminado = true;
      rechazar(error);
    };
    proceso.on('error', (error) => fallar(new Error(`No se pudo ejecutar "${motor}": ${error.message}. ¿Está instalado y en el PATH?`)));
    proceso.stderr.on('data', (parte: Buffer) => errores.push(parte));
    if (opciones.destino) proceso.stdout.pipe(opciones.destino, { end: false });
    else proceso.stdout.on('data', (parte: Buffer) => salida.push(parte));
    // Si mariadb termina antes de leer todo (por un error), la escritura falla con EPIPE: el error real llega en stderr.
    proceso.stdin.on('error', () => undefined);
    if (typeof opciones.entrada === 'string') proceso.stdin.end(opciones.entrada);
    else if (opciones.entrada) {
      opciones.entrada.on('error', (error) => {
        proceso.kill();
        fallar(error);
      });
      opciones.entrada.pipe(proceso.stdin);
    } else proceso.stdin.end();
    proceso.on('close', (codigo) => {
      const listo = () => {
        if (terminado) return;
        terminado = true;
        resolver({ codigo, salida: Buffer.concat(salida).toString(), errores: limpiarErrores(Buffer.concat(errores).toString()) });
      };
      if (opciones.destino) opciones.destino.end(listo);
      else listo();
    });
  });

/** Quita el aviso de "contraseña en la línea de comandos" de MariaDB: no es un error. */
const limpiarErrores = (texto: string) =>
  texto
    .split('\n')
    .filter((linea) => linea.trim() && !/password on the command line/i.test(linea))
    .join(' ')
    .trim();

/**
 * Nombre del contenedor del servicio `db` del compose. DB_CONTENEDOR en el .env lo fija a mano si hay más de uno.
 */
export const contenedorDb = async () => {
  const fijo = process.env.DB_CONTENEDOR?.trim();
  if (fijo) return fijo;
  const { codigo, salida, errores } = await ejecutar(['ps', '--filter', 'label=com.docker.compose.service=db', '--format', '{{.Names}}|{{.Labels}}']);
  if (codigo !== 0) throw new Error(`No se pudo consultar los contenedores: ${errores || `código ${codigo}`}`);
  const filas = salida.split('\n').map((l) => l.trim()).filter(Boolean);
  if (filas.length === 0) throw new Error('La base no está corriendo. Levántala con: podman compose up -d db correo');
  if (filas.length === 1) return filas[0].split('|')[0];
  // Con varios proyectos abiertos, se elige el de esta carpeta (podman-compose y Docker usan su nombre como proyecto).
  const proyecto = basename(process.cwd()).toLowerCase();
  const propio = filas.filter((f) => f.toLowerCase().includes(`project=${proyecto}`) || f.toLowerCase().includes(`project:${proyecto}`));
  if (propio.length === 1) return propio[0].split('|')[0];
  throw new Error(`Hay varios contenedores de base (${filas.map((f) => f.split('|')[0]).join(', ')}). Indica cuál en DB_CONTENEDOR del .env.`);
};

/**
 * Corre `script` con sh dentro del contenedor. Los valores van como $1, $2…, nunca pegados al texto del comando.
 * Falla con el mensaje de MariaDB si el comando termina con error.
 */
export const enContenedor = async (
  contenedor: string,
  script: string,
  args: string[] = [],
  opciones: { entrada?: Readable | string; destino?: Writable } = {},
) => {
  const { codigo, salida, errores } = await ejecutar(['exec', '-i', contenedor, 'sh', '-c', script, 'sh', ...args], opciones);
  if (codigo !== 0) throw new Error(`MariaDB terminó con código ${codigo}${errores ? `: ${errores}` : ''}`);
  return salida;
};

/** mariadb como root, leyendo SQL de la entrada estándar. */
export const MARIADB_ROOT = 'exec mariadb -uroot -p"$MARIADB_ROOT_PASSWORD"';
