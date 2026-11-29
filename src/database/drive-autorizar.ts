// D18 · Autoriza al SSM a usar el Google Drive de una cuenta (se hace una sola vez por cuenta).
//   npm run drive:autorizar
// Necesita DRIVE_CLIENT_ID y DRIVE_CLIENT_SECRET en el .env (cliente OAuth tipo "App de escritorio" de Google Cloud).
// Abre la página de Google en el navegador, inicias sesión con la cuenta dueña del Drive y aceptas. Al volver, el
// script imprime DRIVE_REFRESH_TOKEN para copiarlo al .env. El token es secreto: no lo subas a GitHub ni lo compartas.
// Alcance drive.file: el SSM solo ve las carpetas y archivos que él mismo crea; no puede leer nada más de esa cuenta.
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ALCANCE_DRIVE } from '../modules/planes/drive';

const clientId = process.env.DRIVE_CLIENT_ID?.trim();
const clientSecret = process.env.DRIVE_CLIENT_SECRET?.trim();
if (!clientId || !clientSecret) {
  console.error('✖ Define DRIVE_CLIENT_ID y DRIVE_CLIENT_SECRET en el .env antes de autorizar (ver README, sección Google Drive).');
  process.exit(1);
}

const estado = randomBytes(16).toString('hex');
const servidor = createServer();

const terminar = (codigo: number) => {
  servidor.close();
  process.exit(codigo);
};

servidor.on('request', async (peticion, respuesta) => {
  const { port } = servidor.address() as AddressInfo;
  const url = new URL(peticion.url ?? '/', `http://127.0.0.1:${port}`);
  if (url.pathname !== '/') {
    respuesta.writeHead(404).end();
    return;
  }
  const responder = (texto: string) => {
    respuesta.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    respuesta.end(`<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px"><h2>${texto}</h2><p>Ya puedes cerrar esta pestaña y volver a la consola.</p></body>`);
  };
  const codigo = url.searchParams.get('code');
  if (url.searchParams.get('state') !== estado || !codigo) {
    responder('No se recibió la autorización de Google.');
    console.error(`✖ Google no autorizó el acceso: ${url.searchParams.get('error') ?? 'respuesta incompleta'}.`);
    terminar(1);
    return;
  }
  const intercambio = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: codigo, client_id: clientId, client_secret: clientSecret, redirect_uri: `http://127.0.0.1:${port}`, grant_type: 'authorization_code' }),
  });
  const datos = (await intercambio.json()) as { refresh_token?: string; error_description?: string; error?: string };
  if (!intercambio.ok || !datos.refresh_token) {
    responder('Google no entregó el permiso permanente.');
    console.error(`✖ ${datos.error_description ?? datos.error ?? 'Sin refresh token'}. Quita el acceso del SSM en https://myaccount.google.com/permissions y vuelve a intentarlo.`);
    terminar(1);
    return;
  }
  responder('Listo: el SSM ya puede usar este Google Drive.');
  console.log('\n✔ Autorizado. Copia esta línea a tu archivo .env (o env-pruebas.txt) y no la compartas:\n');
  console.log(`DRIVE_REFRESH_TOKEN=${datos.refresh_token}\n`);
  console.log('Después pon CARPETAS_PROVEEDOR=drive, reinicia el backend y corre npm run drive:sincronizar.');
  terminar(0);
});

servidor.listen(0, '127.0.0.1', () => {
  const { port } = servidor.address() as AddressInfo;
  const parametros = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `http://127.0.0.1:${port}`,
    response_type: 'code',
    scope: ALCANCE_DRIVE,
    access_type: 'offline',
    prompt: 'consent',
    state: estado,
  });
  console.log('1. Abre este enlace en el navegador e inicia sesión con la cuenta dueña del Drive:\n');
  console.log(`https://accounts.google.com/o/oauth2/v2/auth?${parametros}\n`);
  console.log('2. Acepta el permiso. Si Google avisa que la app no está verificada: "Configuración avanzada" → "Ir a SSM".');
  console.log(`   Esperando la respuesta en http://127.0.0.1:${port} … (Ctrl + C para cancelar)`);
});
