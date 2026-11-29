// D18 · Lleva a Google Drive lo que el proveedor local dejó en disco. Se puede correr varias veces: no duplica nada.
//   npm run drive:sincronizar
// Requiere CARPETAS_PROVEEDOR=drive y las variables DRIVE_* en el .env. Pasos:
//   1. Crea en Drive la carpeta de cada ciclo y guarda su enlace (se ve en Administración → Ciclos).
//   2. Sube cada evidencia de archivo que aún no esté en Drive, leyéndola de CARPETAS_DIR, y guarda su enlace.
// No borra nada del disco ni de Drive.
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { DataSource } from 'typeorm';
import { crearCarpetasDrive } from '../modules/planes/drive';
import { rutaCarpetaCiclo } from '../modules/planes/reglas';
import { usaDrive } from './almacen';
import { rutaLocal } from './evidencias-ejemplo';

const main = async () => {
  if (!usaDrive()) throw new Error('Pon CARPETAS_PROVEEDOR=drive en el .env antes de sincronizar.');
  const drive = crearCarpetasDrive((clave) => process.env[clave]);
  const base = process.env.CARPETAS_DIR ?? 'storage';

  const ds = new DataSource({
    type: 'mariadb',
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME ?? 'ssm',
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  await ds.initialize();
  console.log(`Base: ${process.env.DB_NAME ?? 'ssm'} · Drive: ${process.env.DRIVE_CARPETA_RAIZ?.trim() || 'SSM'} · Disco: ${base}`);

  const ciclos: Array<{ id: string; nombre: string; licenciatura: string }> = await ds.query(
    'SELECT c.ciclo_id AS id, c.nombre, l.nombre AS licenciatura FROM ciclo_acreditacion c JOIN licenciatura l ON l.licenciatura_id = c.licenciatura_id ORDER BY l.nombre, c.vigencia_inicio',
  );
  for (const ciclo of ciclos) {
    const carpeta = await drive.asegurar(rutaCarpetaCiclo(ciclo.licenciatura, ciclo.nombre));
    await ds.query('UPDATE ciclo_acreditacion SET carpeta_ruta = ?, carpeta_url = ? WHERE ciclo_id = ?', [carpeta.ruta, carpeta.url, ciclo.id]);
  }
  console.log(`✔ Carpetas de ${ciclos.length} ciclos listas en Drive.`);

  const evidencias: Array<{ id: string; ubicacion: string }> = await ds.query("SELECT evidencia_id AS id, ubicacion FROM evidencia WHERE origen = 'ARCHIVO' ORDER BY evidencia_id");
  let subidas = 0;
  let yaEstaban = 0;
  const faltantes: string[] = [];
  for (const evidencia of evidencias) {
    if (await drive.existe(evidencia.ubicacion)) {
      yaEstaban += 1;
      continue;
    }
    const ruta = rutaLocal(base, evidencia.ubicacion);
    const contenido = ruta ? await readFile(ruta).catch(() => null) : null;
    if (!contenido) {
      faltantes.push(evidencia.ubicacion);
      continue;
    }
    const guardado = await drive.escribirEn(evidencia.ubicacion, contenido);
    await ds.query('UPDATE evidencia SET url_vista = ? WHERE evidencia_id = ?', [guardado.url, evidencia.id]);
    subidas += 1;
  }
  console.log(`✔ Evidencias: ${subidas} subidas, ${yaEstaban} ya estaban en Drive.`);
  if (faltantes.length) {
    console.log(`• ${faltantes.length} no están ni en Drive ni en ${base} (los PDF de ejemplo se recrean con npm run seed):`);
    faltantes.slice(0, 10).forEach((u) => console.log(`  - ${u}`));
  }
  await ds.destroy();
};

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
