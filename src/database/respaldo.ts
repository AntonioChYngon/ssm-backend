// D21 · Respaldo de la base de datos y marca para el panel técnico.
//   npm run respaldo
// Corre mariadb-dump DENTRO del contenedor `db` (podman; con Docker: CONTENEDOR_CMD=docker) y guarda el volcado en
// RESPALDOS_DIR (por defecto ./respaldos, fuera de Git) como <base>-AAAAMMDD-HHMMSS.sql. Respalda la base de DB_NAME
// del .env (ssm o ssm_pruebas). La contraseña de root se toma del propio contenedor: no pasa por esta consola.
// Al terminar deja la fecha y el tamaño en marca_sistema para que Administración lo vea en "Estado del sistema".
// Para cargar un respaldo o regresar la base a su estado inicial: npm run base (D22).
import 'dotenv/config';
import { baseConfigurada, crearRespaldo } from './operaciones-base';

const main = async () => {
  console.log(`Respaldando la base ${baseConfigurada()}…`);
  const { ruta, bytes, marca } = await crearRespaldo();
  console.log(`✔ Respaldo guardado: ${ruta} (${(bytes / 1_048_576).toFixed(1)} MB)`);
  if (marca) console.log('✔ Fecha registrada para el panel "Estado del sistema".');
};

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
