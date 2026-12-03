// D22 · Herramienta de base de datos para el equipo.
//   npm run base                          menú: 1) copia de seguridad  2) cargar una copia  3) estado inicial  4) migración
//   npm run base -- respaldar
//   npm run base -- restaurar [archivo.sql]
//   npm run base -- reiniciar [--cuentas="C:/.../cuentas-pruebas.json"] [--sin-apartar]
//   npm run base -- migrar [db/migraciones/archivo.sql]
// En Windows también se puede abrir con doble clic: base-datos.cmd (en la raíz del repositorio).
//
// Siempre trabaja sobre la base de DB_NAME del .env. Cargar una copia y regresar al estado inicial BORRAN la base:
// piden escribir su nombre para confirmar (o --confirmar=<base>) y antes guardan un respaldo automático del estado
// actual, así que cualquier error se deshace cargando ese respaldo.
import 'dotenv/config';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { confirmacionValida } from './base-reglas';
import { contenedorDb } from './contenedor';
import {
  aplicarMigracion,
  baseConfigurada,
  carpetaEvidenciasConArchivos,
  carpetaRespaldos,
  crearRespaldo,
  listarMigraciones,
  listarRespaldos,
  reiniciarBase,
  resolverArchivo,
  restaurarRespaldo,
  validarMigracion,
  validarRespaldo,
} from './operaciones-base';

// Las respuestas se guardan en una fila: así también funciona con la entrada redirigida (echo 1 | npm run base),
// donde readline lee todas las líneas de golpe antes de que se haga la pregunta.
const consola = createInterface({ input: process.stdin, terminal: false });
const respuestas: string[] = [];
const esperando: ((linea: string) => void)[] = [];
let entradaCerrada = false;
consola.on('line', (linea) => {
  const siguiente = esperando.shift();
  if (siguiente) siguiente(linea);
  else respuestas.push(linea);
});
consola.on('close', () => {
  entradaCerrada = true;
  esperando.splice(0).forEach((responder) => responder(''));
});
/** Una línea escrita por la persona. Si ya no hay entrada, responde vacío (equivale a cancelar). */
const preguntar = (texto: string) => {
  process.stdout.write(texto);
  const lista = respuestas.shift();
  if (lista !== undefined) return Promise.resolve(lista);
  if (entradaCerrada) return Promise.resolve('');
  return new Promise<string>((responder) => esperando.push(responder));
};

const argumentos = process.argv.slice(2);
const opcion = (nombre: string) => argumentos.find((a) => a.startsWith(`--${nombre}=`))?.slice(nombre.length + 3);
const bandera = (nombre: string) => argumentos.includes(`--${nombre}`);
const posicionales = argumentos.filter((a) => !a.startsWith('--'));

const megas = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
const fechaLegible = (d: Date) =>
  d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });

/** Avisa si el backend sigue encendido: mientras corre puede escribir en la base que estamos borrando. */
const backendEncendido = () =>
  new Promise<boolean>((resolver) => {
    const socket = connect({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3001) });
    const fin = (encendido: boolean) => {
      socket.destroy();
      resolver(encendido);
    };
    socket.setTimeout(700, () => fin(false));
    socket.once('connect', () => fin(true));
    socket.once('error', () => fin(false));
  });

/** Confirmación de una operación que borra la base. Devuelve false si la persona se arrepiente. */
const confirmarBorrado = async (base: string, queHara: string[]) => {
  console.log('');
  console.log(`⚠ ATENCIÓN: esto BORRA todo lo que hay ahora en la base ${base}.`);
  queHara.forEach((linea) => console.log(`  • ${linea}`));
  if (await backendEncendido()) {
    console.log('');
    console.log('⚠ El backend parece estar encendido. Detenlo (Ctrl + C en su ventana) antes de continuar.');
  }
  const dada = opcion('confirmar');
  if (dada !== undefined) return confirmacionValida(dada, base);
  console.log('');
  const escrito = await preguntar(`Para continuar escribe el nombre de la base (${base}) y pulsa Enter. Para cancelar solo pulsa Enter: `);
  return confirmacionValida(escrito, base);
};

const respaldar = async () => {
  console.log(`Creando copia de seguridad de ${baseConfigurada()}…`);
  const { ruta, bytes, marca } = await crearRespaldo();
  console.log(`✔ Copia guardada: ${ruta} (${megas(bytes)})`);
  if (marca) console.log('✔ Fecha registrada en el panel "Estado del sistema".');
  if (await carpetaEvidenciasConArchivos()) {
    console.log('• Los archivos de evidencias no van dentro de la copia: siguen en la carpeta de CARPETAS_DIR.');
  }
};

/** Archivo a restaurar: el que se pasó como argumento o uno elegido de la lista. */
const elegirRespaldo = async () => {
  if (posicionales[1]) return resolverArchivo(posicionales[1]);
  const respaldos = (await listarRespaldos()).slice(0, 15);
  if (respaldos.length === 0) {
    throw new Error(`No hay copias de ${baseConfigurada()} en ${carpetaRespaldos()}. Crea una con la opción 1 o indica la ruta del archivo.`);
  }
  console.log('');
  console.log(`Copias de ${baseConfigurada()} (de la más reciente a la más antigua):`);
  respaldos.forEach((r, i) => console.log(`  ${String(i + 1).padStart(2)}) ${fechaLegible(r.fecha)} · ${megas(r.bytes)} · ${r.ruta.split(/[\\/]/).pop()}`));
  console.log('');
  const elegido = (await preguntar('Número de la copia a cargar, o la ruta de otro archivo (Enter para cancelar): ')).trim();
  if (!elegido) return null;
  const numero = Number(elegido);
  if (Number.isInteger(numero)) {
    const respaldo = respaldos[numero - 1];
    if (!respaldo) throw new Error(`No hay una copia con el número ${numero}.`);
    return respaldo.ruta;
  }
  return resolverArchivo(elegido);
};

const restaurar = async () => {
  const base = baseConfigurada();
  const ruta = await elegirRespaldo();
  if (!ruta) return console.log('Cancelado. No se cambió nada.');
  await validarRespaldo(ruta);
  const confirmado = await confirmarBorrado(base, [
    `Se cargará la copia: ${ruta}`,
    'Antes se guarda automáticamente una copia del estado actual (por si quieres regresar).',
    'Las evidencias (archivos) no se tocan.',
  ]);
  if (!confirmado) return console.log('Cancelado. No se cambió nada.');
  console.log('Cargando la copia…');
  const { previo } = await restaurarRespaldo(ruta);
  if (previo) console.log(`✔ Copia del estado anterior: ${previo.ruta}`);
  console.log(`✔ La base ${base} quedó como en la copia elegida.`);
  console.log('• Vuelve a encender el backend: npm run start:dev');
};

const reiniciar = async () => {
  const base = baseConfigurada();
  const esPruebas = /prueba/i.test(base);
  const evidencias = bandera('sin-apartar') ? null : await carpetaEvidenciasConArchivos();
  const datosEjemplo = process.env.SEED_DATOS_DESARROLLO === 'true';

  let cuentasJson = opcion('cuentas') ?? process.env.CUENTAS_PRUEBAS_JSON?.trim();
  if (esPruebas && !cuentasJson && opcion('confirmar') === undefined) {
    cuentasJson = (await preguntar('Ruta del JSON con las cuentas del equipo (Enter para omitirlas): ')).trim().replace(/^"|"$/g, '') || undefined;
  }
  if (cuentasJson && !esPruebas) {
    console.log('• Las cuentas del equipo solo se cargan en bases de pruebas: se omiten.');
    cuentasJson = undefined;
  }
  if (cuentasJson) cuentasJson = await resolverArchivo(cuentasJson);

  const confirmado = await confirmarBorrado(base, [
    'Antes se guarda automáticamente una copia del estado actual (por si quieres regresar).',
    'La base se crea de nuevo con el esquema actual (db/ssm_mariadb.sql).',
    `Se cargan los catálogos y las cuentas del .env${datosEjemplo ? ', y los planes de ejemplo (SEED_DATOS_DESARROLLO=true)' : ', sin planes de ejemplo'}.`,
    cuentasJson ? `Se crean las cuentas del equipo de ${cuentasJson}.` : 'No se cargan cuentas del equipo.',
    evidencias ? `Las evidencias actuales se apartan (no se borran) de ${evidencias}.` : 'Las evidencias no se tocan.',
    'Las contraseñas cambiadas desde el sistema regresan a las del .env o del JSON.',
  ]);
  if (!confirmado) return console.log('Cancelado. No se cambió nada.');

  try {
    await reiniciarBase({ apartarEvidencias: Boolean(evidencias), cuentasJson }, (texto) => console.log(texto));
  } catch (error) {
    console.error(`✖ ${(error as Error).message}`);
    console.error('  Si la base ya se había borrado, la copia de seguridad automática está en la carpeta de respaldos:');
    console.error('  cárgala con la opción 2, o termina el proceso a mano con npm run seed.');
    process.exitCode = 1;
    return;
  }
  console.log('');
  console.log(`✔ La base ${base} regresó a su estado inicial.`);
  console.log('• Vuelve a encender el backend: npm run start:dev');
};

const migrar = async () => {
  const base = baseConfigurada();
  let ruta: string | null = posicionales[1] ? await resolverArchivo(posicionales[1]) : null;
  if (!ruta) {
    const migraciones = (await listarMigraciones()).slice(0, 15);
    if (!migraciones.length) throw new Error('No hay migraciones en db/migraciones.');
    console.log('');
    console.log('Migraciones (de la más reciente a la más antigua). Aplica solo las que tu base aún no tenga:');
    migraciones.forEach((m, i) => console.log(`  ${String(i + 1).padStart(2)}) ${m.split(/[\\/]/).pop()}`));
    console.log('');
    const elegido = (await preguntar('Número de la migración (Enter para cancelar): ')).trim();
    if (!elegido) return console.log('Cancelado. No se cambió nada.');
    ruta = migraciones[Number(elegido) - 1] ?? null;
    if (!ruta) throw new Error(`No hay una migración con el número ${elegido}.`);
  }
  await validarMigracion(ruta);
  console.log('');
  console.log(`Se aplicará ${ruta.split(/[\\/]/).pop()} a la base ${base}. Antes se guarda una copia automática.`);
  if (await backendEncendido()) console.log('⚠ El backend parece estar encendido. Detenlo (Ctrl + C en su ventana) antes de continuar.');
  const confirmado = opcion('confirmar') !== undefined
    ? confirmacionValida(opcion('confirmar') ?? '', base)
    : confirmacionValida(await preguntar(`Para continuar escribe el nombre de la base (${base}). Para cancelar solo pulsa Enter: `), base);
  if (!confirmado) return console.log('Cancelado. No se cambió nada.');
  const { previo } = await aplicarMigracion(ruta);
  if (previo) console.log(`✔ Copia del estado anterior: ${previo.ruta}`);
  console.log(`✔ Migración aplicada a ${base}.`);
  console.log('• Vuelve a encender el backend: npm run start:dev');
};

const ACCIONES: Record<string, (() => Promise<void>) | undefined> = { respaldar, restaurar, reiniciar, migrar };

const menu = async () => {
  const contenedor = await contenedorDb();
  console.log('');
  console.log(`SSM · Base de datos ${baseConfigurada()} (contenedor ${contenedor})`);
  console.log('  1) Crear copia de seguridad');
  console.log('  2) Cargar una copia de seguridad');
  console.log('  3) Regresar la base a su estado inicial');
  console.log('  4) Aplicar una migración (db/migraciones)');
  console.log('  0) Salir');
  const elegida = (await preguntar('Opción: ')).trim();
  const OPCIONES: Record<string, (() => Promise<void>) | undefined> = { '1': respaldar, '2': restaurar, '3': reiniciar, '4': migrar };
  const accion = OPCIONES[elegida];
  if (!accion) return console.log('Sin cambios.');
  await accion();
};

const main = async () => {
  const comando = posicionales[0];
  if (!comando) return menu();
  const accion = ACCIONES[comando];
  if (!accion) throw new Error(`Comando desconocido "${comando}". Usa: respaldar, restaurar, reiniciar o migrar.`);
  await accion();
};

main()
  .catch((error: unknown) => {
    console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => consola.close());
