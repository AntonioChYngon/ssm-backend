// Mejora 5 · Calendario (D20). Usa el plan aprobado de Derecho 2024-2029 (metas del 50 % al 30/06/2026; último avance
// 100 · 60 · 20 · 0), así que en 2026 hay metas cumplidas y vencidas y las entregas semestrales 2026-1 y 2026-2. Solo consulta.
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { crearApp, tokenDe, tokenDeCoordinacion } from './app';

type Evento = { tipo: string; estado: string; fecha: string; licenciatura: string; enlace: string; area: string | null; numero: number | null };

describe('Mejora 5 · calendario y línea del tiempo del ciclo', () => {
  let app: INestApplication;
  let admin: string;
  let derecho: string;
  let economia: string;
  let derechoId: string;
  const api = () => request(app.getHttpServer());
  const como = (token: string, ruta: string) => api().get(`/api${ruta}`).set('Authorization', `Bearer ${token}`);
  const ANIO = 'desde=2026-01-01&hasta=2026-12-31';

  beforeAll(async () => {
    app = await crearApp();
    admin = await tokenDe(app, 'ADMIN');
    derecho = await tokenDeCoordinacion(app, 'DER');
    economia = await tokenDeCoordinacion(app, 'ECO');
    const [fila] = await app.get(DataSource).query("SELECT licenciatura_id AS id FROM licenciatura WHERE clave = 'DER'");
    derechoId = String(fila.id);
  });

  afterAll(async () => {
    await app.close();
  });

  it('el Administrador ve metas cumplidas y vencidas y las entregas del año, con enlace a su registro', async () => {
    const { body } = await como(admin, `/calendario?${ANIO}&licenciaturaIds=${derechoId}`).expect(200);
    expect(body).toMatchObject({ desde: '2026-01-01', hasta: '2026-12-31' });
    const eventos: Evento[] = body.eventos;
    expect(eventos.every((e) => e.licenciatura === 'Derecho' && e.fecha >= '2026-01-01' && e.fecha <= '2026-12-31')).toBe(true);
    const metas = eventos.filter((e) => e.tipo === 'META' && e.fecha === '2026-06-30');
    expect(metas.some((e) => e.estado === 'CUMPLIDA')).toBe(true);
    expect(metas.some((e) => e.estado === 'VENCIDA')).toBe(true);
    expect(metas.every((e) => /^\/admin\/planes\/\d+$/.test(e.enlace) && typeof e.numero === 'number')).toBe(true);
    const entregas = eventos.filter((e) => e.tipo === 'ENTREGA').map((e) => e.fecha);
    expect(entregas).toEqual(expect.arrayContaining(['2026-01-31', '2026-07-31']));
    // Ordenados por fecha.
    expect(eventos.map((e) => e.fecha)).toEqual([...eventos.map((e) => e.fecha)].sort());
    expect(body.ciclos.some((c: { licenciatura: string }) => c.licenciatura === 'Derecho')).toBe(true);
  });

  it('filtra por tipo y por área responsable', async () => {
    const soloEntregas = await como(admin, `/calendario?${ANIO}&licenciaturaIds=${derechoId}&tipos=ENTREGA`).expect(200);
    expect(soloEntregas.body.eventos.length).toBeGreaterThan(0);
    expect(soloEntregas.body.eventos.every((e: Evento) => e.tipo === 'ENTREGA')).toBe(true);

    const { body } = await como(admin, `/calendario?${ANIO}&licenciaturaIds=${derechoId}`).expect(200);
    const area: string | undefined = body.areas[0];
    expect(area).toBeDefined();
    const filtrado = await como(admin, `/calendario?${ANIO}&licenciaturaIds=${derechoId}&area=${encodeURIComponent(area!.toUpperCase())}`).expect(200);
    expect(filtrado.body.eventos.length).toBeGreaterThan(0);
    // Las entregas y fechas del ciclo no tienen área: quedan fuera al filtrar por área.
    expect(filtrado.body.eventos.every((e: Evento) => e.area !== null)).toBe(true);
  });

  it('la coordinación solo ve su licenciatura, con enlaces a sus pantallas', async () => {
    const propio = await como(derecho, `/calendario?${ANIO}`).expect(200);
    expect(propio.body.eventos.length).toBeGreaterThan(0);
    expect(propio.body.eventos.every((e: Evento) => e.licenciatura === 'Derecho' && e.enlace.startsWith('/licenciatura/'))).toBe(true);
    // Pedir otra licenciatura no amplía su alcance.
    const ajeno = await como(economia, `/calendario?${ANIO}&licenciaturaIds=${derechoId}`).expect(200);
    expect(ajeno.body.eventos.some((e: Evento) => e.licenciatura === 'Derecho')).toBe(false);
  });

  it('rechaza rangos inválidos y tipos desconocidos', async () => {
    await como(admin, '/calendario?desde=2026-12-31&hasta=2026-01-01').expect(400);
    await como(admin, '/calendario?desde=2026-01-01&hasta=2027-12-31').expect(400);
    await como(admin, '/calendario?tipos=FIESTA').expect(400);
    await como(admin, '/calendario?desde=31-12-2026').expect(400);
    await api().get('/api/calendario').expect(401);
  });
});
