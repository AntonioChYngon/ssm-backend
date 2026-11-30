// Mejora 10 · Panel técnico (D21). En CI: base conectada, sin SMTP (solo consola) y recordatorios desactivados.
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { crearApp, tokenDe, tokenDeCoordinacion } from './app';

describe('Mejora 10 · estado del sistema', () => {
  let app: INestApplication;
  let admin: string;
  let derecho: string;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await crearApp();
    admin = await tokenDe(app, 'ADMIN');
    derecho = await tokenDeCoordinacion(app, 'DER');
  });

  afterAll(async () => {
    await app.close();
  });

  it('solo la Administración lo consulta', async () => {
    await api().get('/api/sistema/estado').expect(401);
    await api().get('/api/sistema/estado').set('Authorization', `Bearer ${derecho}`).expect(403);
  });

  it('revisa cada servicio y no expone secretos ni rutas', async () => {
    const respuesta = await api().get('/api/sistema/estado').set('Authorization', `Bearer ${admin}`).expect(200);
    const { body } = respuesta;
    expect(['OK', 'ADVERTENCIA', 'ERROR']).toContain(body.general);
    expect(body.baseDatos.nombre).toBe(process.env.DB_NAME ?? 'ssm');
    expect(['OK', 'ADVERTENCIA']).toContain(body.baseDatos.estado);
    expect(typeof body.baseDatos.ms).toBe('number');
    for (const clave of ['correo', 'correosFallidos', 'almacenamiento', 'conversor', 'recordatorios', 'respaldo']) {
      expect(['OK', 'ADVERTENCIA', 'ERROR', 'SIN_CONFIGURAR']).toContain(body[clave].estado);
      expect(typeof body[clave].detalle).toBe('string');
    }
    expect(body.recordatorios.estado).toBe('SIN_CONFIGURAR');
    expect(body.version.backend).toMatch(/^\d+\.\d+\.\d+/);

    const texto = respuesta.text;
    const secretos = [process.env.DB_PASSWORD, process.env.JWT_SECRET, process.env.SEED_ADMIN_PASSWORD, process.env.SEED_CAPTURA_PASSWORD, process.env.SMTP_PASSWORD, process.env.SMTP_USER, process.env.SMTP_HOST, process.env.DB_USER]
      .filter((v): v is string => Boolean(v && v.length >= 4));
    for (const secreto of secretos) expect(texto).not.toContain(secreto);
    const carpeta = process.env.CARPETAS_DIR;
    if (carpeta && carpeta.length >= 4) expect(texto).not.toContain(carpeta);
  });
});
