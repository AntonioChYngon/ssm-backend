import { ArchivoNoEncontrado } from './carpetas';
import { crearCarpetasDrive, textoConsulta } from './drive';

type Nodo = { id: string; name: string; parent: string; carpeta: boolean; contenido?: Buffer };

/** Drive en memoria: responde lo justo de la API v3 que usa el proveedor. */
const driveFalso = () => {
  const nodos: Nodo[] = [];
  const subidas = new Map<string, { name: string; parent: string }>();
  const llamadas: string[] = [];
  let siguiente = 1;
  let tokens = 0;

  const json = (cuerpo: unknown, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(cuerpo), { status: 200, headers: { 'Content-Type': 'application/json', ...extra } });

  const pedir = async (entrada: string | URL | Request, opciones: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(entrada));
    const metodo = opciones.method ?? 'GET';
    llamadas.push(`${metodo} ${url.pathname}`);
    if (url.hostname === 'oauth2.googleapis.com') {
      tokens += 1;
      return json({ access_token: `t${tokens}`, expires_in: 3600 });
    }
    if (url.pathname === '/drive/v3/files' && metodo === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      const [, nombre] = /name = '((?:\\'|[^'])*)'/.exec(q) ?? [];
      const [, padre] = /'([^']*)' in parents/.exec(q) ?? [];
      const carpeta = q.includes("mimeType = 'application/vnd.google-apps.folder'");
      const limpio = nombre.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      const hallados = nodos.filter((n) => n.name === limpio && n.parent === padre && n.carpeta === carpeta);
      return json({ files: hallados.map((n) => ({ id: n.id, webViewLink: `https://drive/${n.id}`, size: String(n.contenido?.length ?? 0) })) });
    }
    if (url.pathname === '/drive/v3/files' && metodo === 'POST') {
      const datos = JSON.parse(String(opciones.body)) as { name: string; parents: string[] };
      const nodo = { id: `c${siguiente++}`, name: datos.name, parent: datos.parents[0], carpeta: true };
      nodos.push(nodo);
      return json({ id: nodo.id, webViewLink: `https://drive/${nodo.id}` });
    }
    if (url.pathname === '/upload/drive/v3/files' && metodo === 'POST') {
      const datos = JSON.parse(String(opciones.body)) as { name: string; parents: string[] };
      const sesion = `s${siguiente++}`;
      subidas.set(sesion, { name: datos.name, parent: datos.parents[0] });
      return json({}, { Location: `https://www.googleapis.com/upload/sesion/${sesion}` });
    }
    if (url.pathname.startsWith('/upload/sesion/') && metodo === 'PUT') {
      const sesion = subidas.get(url.pathname.split('/').pop() ?? '');
      if (!sesion) return new Response('sin sesion', { status: 404 });
      const nodo = { id: `a${siguiente++}`, ...sesion, carpeta: false, contenido: Buffer.from(opciones.body as Uint8Array) };
      nodos.push(nodo);
      return json({ id: nodo.id, webViewLink: `https://drive/${nodo.id}`, size: String(nodo.contenido.length) });
    }
    const descarga = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (descarga && url.searchParams.get('alt') === 'media') {
      const nodo = nodos.find((n) => n.id === decodeURIComponent(descarga[1]));
      return nodo ? new Response(new Uint8Array(nodo.contenido ?? Buffer.alloc(0))) : new Response('no', { status: 404 });
    }
    return new Response('ruta no simulada', { status: 500 });
  };
  return { nodos, llamadas, pedir: pedir as typeof fetch, tokens: () => tokens };
};

const config = (extra: Record<string, string> = {}) => {
  const valores: Record<string, string> = { DRIVE_CLIENT_ID: 'cliente', DRIVE_CLIENT_SECRET: 'secreto', DRIVE_REFRESH_TOKEN: 'refresh', DRIVE_CARPETA_RAIZ: 'SSM-pruebas', ...extra };
  return (clave: string) => valores[clave];
};

const leer = async (contenido: NodeJS.ReadableStream) => {
  const partes: Buffer[] = [];
  for await (const parte of contenido) partes.push(Buffer.from(parte as Buffer));
  return Buffer.concat(partes).toString();
};

describe('Proveedor de carpetas en Google Drive (D18)', () => {
  it('pide las credenciales que faltan', () => {
    expect(() => crearCarpetasDrive(config({ DRIVE_REFRESH_TOKEN: '' }))).toThrow('DRIVE_REFRESH_TOKEN');
  });

  it('crea la ruta del ciclo bajo la carpeta raíz una sola vez y devuelve su enlace', async () => {
    const drive = driveFalso();
    const carpetas = crearCarpetasDrive(config(), drive.pedir);
    const ruta = ['Evidencias', 'Derecho', '2024-2029'];
    const [a, b] = await Promise.all([carpetas.asegurar(ruta), carpetas.asegurar(ruta)]);
    expect(a).toEqual({ ruta: '/Evidencias/Derecho/2024-2029', url: expect.stringMatching(/^https:\/\/drive\//) });
    expect(b).toEqual(a);
    expect(drive.nodos.filter((n) => n.carpeta).map((n) => n.name)).toEqual(['SSM-pruebas', 'Evidencias', 'Derecho', '2024-2029']);
    expect(drive.nodos.find((n) => n.name === 'SSM-pruebas')?.parent).toBe('root');
    // El access token se pide una vez y se reutiliza.
    expect(drive.tokens()).toBe(1);
  });

  it('guarda una evidencia, la vuelve a abrir y nunca la sobrescribe', async () => {
    const drive = driveFalso();
    const carpetas = crearCarpetasDrive(config(), drive.pedir);
    const ruta = ['Evidencias', "Ciencias O'Gorman", '2024-2029', 'Informe-2027-1', 'Rec-01'];
    const guardado = await carpetas.guardar(ruta, 'abc.pdf', Buffer.from('%PDF-1.4 hola'));
    expect(guardado.ubicacion).toBe("/Evidencias/Ciencias O'Gorman/2024-2029/Informe-2027-1/Rec-01/abc.pdf");
    expect(guardado.url).toMatch(/^https:\/\/drive\//);

    const { contenido, tamano } = await carpetas.abrir(guardado.ubicacion);
    expect(await leer(contenido)).toBe('%PDF-1.4 hola');
    expect(tamano).toBe(13);
    await expect(carpetas.guardar(ruta, 'abc.pdf', Buffer.from('otro'))).rejects.toThrow('Ya existe');
    await expect(carpetas.guardar(ruta, '../x.pdf', Buffer.from('x'))).rejects.toThrow('no permitido');
  });

  it('avisa con ArchivoNoEncontrado si falta la carpeta o el archivo, sin crear nada', async () => {
    const drive = driveFalso();
    const carpetas = crearCarpetasDrive(config(), drive.pedir);
    await carpetas.asegurar(['Evidencias']);
    const antes = drive.nodos.length;
    await expect(carpetas.abrir('/Evidencias/Derecho/2024-2029/x.pdf')).rejects.toBeInstanceOf(ArchivoNoEncontrado);
    expect(await carpetas.existe('/Evidencias/Derecho/2024-2029/x.pdf')).toBe(false);
    expect(drive.nodos.length).toBe(antes);
  });

  it('sube un archivo a una ubicación lógica completa (drive:sincronizar)', async () => {
    const drive = driveFalso();
    const carpetas = crearCarpetasDrive(config(), drive.pedir);
    await carpetas.escribirEn('/Evidencias/Derecho/2019-2024/ejemplo-1.pdf', Buffer.from('pdf'));
    expect(await carpetas.existe('/Evidencias/Derecho/2019-2024/ejemplo-1.pdf')).toBe(true);
  });

  it('escapa comillas y diagonales en las consultas', () => {
    expect(textoConsulta("O'Gorman \\ x")).toBe("O\\'Gorman \\\\ x");
  });
});
