// Dashboards con datos reales. Derecho (plan aprobado; último informe capturado 2027-1: 100 · 60 · 20 · 0, metas al 50 %
// para el 30/06/2026) da avance real 45 % y dos rezagos. El esperado sube con el tiempo (50 % hoy), así que solo se acota. Solo consulta.
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { crearApp, tokenDe, tokenDeCoordinacion } from './app';

describe('Dashboards con datos reales', () => {
  let app: INestApplication;
  let admin: string;
  let derecho: string;
  let derechoId: string;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await crearApp();
    admin = await tokenDe(app, 'ADMIN');
    derecho = await tokenDeCoordinacion(app, 'DER');
    const [fila] = await app.get(DataSource).query("SELECT licenciatura_id AS id FROM licenciatura WHERE clave = 'DER'");
    derechoId = String(fila.id);
  });

  afterAll(async () => {
    await app.close();
  });

  it('el Administrador ve los indicadores y el avance real contra esperado', async () => {
    await api().get('/api/dashboard/admin').set('Authorization', `Bearer ${derecho}`).expect(403);
    const { body } = await api().get('/api/dashboard/admin').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(body.licenciaturas).toBeGreaterThanOrEqual(19);
    expect(body.planesValidados).toBeGreaterThanOrEqual(2);
    const fila = body.avance.find((a: { licenciatura: string }) => a.licenciatura === 'Derecho');
    expect(fila.real).toBe(45);
    expect(fila.esperado).toBeGreaterThanOrEqual(50);
    expect(body.vencimientos.some((v: { licenciatura: string; tipo: string }) => v.licenciatura === 'Derecho' && v.tipo === 'REZAGO')).toBe(true);
    // Cada alerta trae el plan validado al que pertenece, para abrirlo desde el dashboard.
    expect(body.vencimientos.every((v: { planId: string | null }) => typeof v.planId === 'string')).toBe(true);
  });

  it('filtra por licenciatura (HU-13)', async () => {
    const { body } = await api().get(`/api/dashboard/admin?licenciaturaIds=${derechoId}`).set('Authorization', `Bearer ${admin}`).expect(200);
    expect(body).toMatchObject({ licenciaturas: 1, conPlan: 1, planesValidados: 1 });
    expect(body.avance).toEqual([expect.objectContaining({ licenciatura: 'Derecho', real: 45 })]);
    // D19: 100 % → verde; 20 % y 0 % con la meta del 50 % vencida → rojo.
    const { semaforo } = body.avance[0];
    expect(semaforo.ROJO + semaforo.AMARILLO + semaforo.VERDE + semaforo.GRIS).toBe(4);
    expect(semaforo.ROJO).toBeGreaterThanOrEqual(2);
    expect(semaforo.VERDE).toBeGreaterThanOrEqual(1);
    expect(body.semaforo).toEqual(semaforo);
  });

  it('la coordinación ve su ciclo vigente, sus metas y sus alertas', async () => {
    await api().get('/api/dashboard/licenciatura').set('Authorization', `Bearer ${admin}`).expect(403);
    const { body } = await api().get('/api/dashboard/licenciatura').set('Authorization', `Bearer ${derecho}`).expect(200);
    expect(body.ciclo).toMatchObject({ nombre: '2024-2029', licenciatura: 'Derecho', organismo: 'CONAED' });
    expect(body).toMatchObject({ planEstado: 'APROBADO', recomendaciones: 4, atendidas: 1, avance: { real: 45 } });
    expect(body.vencidas).toBeGreaterThanOrEqual(2);
    expect(body.metas[0]).toMatchObject({ estado: 'VENCIDA', esperado: 50 });
    // D19: las rojas van primero en "En riesgo", con su número de recomendación y el motivo.
    expect(body.semaforo.ROJO).toBeGreaterThanOrEqual(2);
    expect(body.enRiesgo[0]).toMatchObject({ color: 'ROJO', numero: expect.any(Number), motivo: expect.any(String) });
    expect(body.enRiesgo.every((r: { color: string }) => r.color === 'ROJO' || r.color === 'AMARILLO')).toBe(true);
  });

  it('D19 · el plan validado y el informe traen el semáforo de cada recomendación', async () => {
    const { body: mio } = await api().get('/api/planes/mio').set('Authorization', `Bearer ${derecho}`).expect(200);
    const colores = mio.plan.recomendacionesDetalle.map((r: { semaforo: { color: string } }) => r.semaforo.color);
    expect(colores).toHaveLength(4);
    expect(colores[0]).toBe('VERDE');
    expect(colores.filter((c: string) => c === 'ROJO').length).toBeGreaterThanOrEqual(2);
    const { body: informes } = await api().get('/api/informes').set('Authorization', `Bearer ${derecho}`).expect(200);
    const { body: informe } = await api().get(`/api/informes/${informes[0].id}`).set('Authorization', `Bearer ${derecho}`).expect(200);
    expect(informe.avances.every((a: { semaforo: { color: string; motivo: string } }) => ['VERDE', 'AMARILLO', 'ROJO', 'GRIS'].includes(a.semaforo.color) && a.semaforo.motivo)).toBe(true);
  });
});
