// HU-07 · Captura del informe y HU-11 · aviso de entrega. Usa el informe 2027-1 de Economía (BORRADOR en los datos de
// desarrollo) y lo deja como estaba al terminar, para no depender del orden de las pruebas.
import { INestApplication } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { pdfDeEjemplo } from '../src/database/evidencias-ejemplo';
import { crearApp, tokenDe, tokenDeCoordinacion } from './app';

type Evidencia = { id: string; origen: string; nombre: string; enlace: string };
type Avance = { recomendacionId: string; numero: number; porcentaje: number | null; metas: Array<{ id: string }>; evidencias: Evidencia[] };

describe('HU-07 · captura del informe de seguimiento', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let admin: string;
  let economia: string;
  let auxiliar: string;
  let derecho: string;
  let id: string;
  let cicloId: string;
  let vigenciaFin: string;
  let avances: Avance[];
  const ids = { evidencia: 0, revision: 0, avances: [] as Array<{ id: string; porcentaje: string; observaciones: string | null }> };
  const api = () => request(app.getHttpServer());
  const como = (token: string) => ({
    put: (ruta: string, cuerpo: object) => api().put(`/api${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo),
    post: (ruta: string, cuerpo: object = {}) => api().post(`/api${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo),
    del: (ruta: string) => api().delete(`/api${ruta}`).set('Authorization', `Bearer ${token}`),
    get: (ruta: string) => api().get(`/api${ruta}`).set('Authorization', `Bearer ${token}`),
  });
  const avance = (n: number) => avances[n - 1]!;
  const ruta = (n: number, resto = '') => `/informes/${id}/avances/${avance(n).recomendacionId}${resto}`;
  /** D25: cuerpo con el % de cada meta de la recomendación n (en los datos de desarrollo cada una tiene una meta). */
  const porMetas = (n: number, ...porcentajes: unknown[]) => ({ metas: avance(n).metas.map((m, i) => ({ metaId: m.id, porcentaje: porcentajes[i] })) });
  const subir = (token: string, n: number, nombre: string, contenido: Buffer) =>
    api().post(`/api${ruta(n, '/evidencias')}`).set('Authorization', `Bearer ${token}`).attach('archivo', contenido, nombre);

  beforeAll(async () => {
    app = await crearApp();
    dataSource = app.get(DataSource);
    admin = await tokenDe(app, 'ADMIN');
    economia = await tokenDeCoordinacion(app, 'ECO');
    auxiliar = await tokenDeCoordinacion(app, 'ECO', 'AUXILIAR');
    derecho = await tokenDeCoordinacion(app, 'DER');
    const [fila] = await dataSource.query(
      `SELECT vi.version_informe_id AS id, c.ciclo_id AS ciclo, c.vigencia_fin AS fin
       FROM version_informe vi JOIN informe i ON i.informe_id = vi.informe_id
       JOIN ciclo_acreditacion c ON c.ciclo_id = i.ciclo_id JOIN licenciatura l ON l.licenciatura_id = c.licenciatura_id
       WHERE l.clave = 'ECO' AND i.nombre_periodo = '2027-1'`,
    );
    id = String(fila.id);
    cicloId = String(fila.ciclo);
    vigenciaFin = String(fila.fin).slice(0, 10);
    const [ev] = await dataSource.query('SELECT COALESCE(MAX(evidencia_id), 0) AS max FROM evidencia');
    const [rev] = await dataSource.query('SELECT COALESCE(MAX(revision_informe_id), 0) AS max FROM revision_informe');
    ids.evidencia = Number(ev.max);
    ids.revision = Number(rev.max);
    ids.avances = await dataSource.query('SELECT avance_id AS id, porcentaje, observaciones FROM avance_recomendacion WHERE version_informe_id = ?', [id]);
    avances = (await como(economia).get(`/informes/${id}`).expect(200)).body.avances;
  });

  afterAll(async () => {
    if (dataSource) {
      await dataSource.query('DELETE FROM evidencia WHERE evidencia_id > ?', [ids.evidencia]);
      await dataSource.query('DELETE FROM observacion_informe WHERE revision_informe_id > ?', [ids.revision]);
      await dataSource.query('DELETE FROM revision_informe WHERE revision_informe_id > ?', [ids.revision]);
      // Avances: se borran los nuevos y se regresan los originales a su % y observaciones.
      await dataSource.query('DELETE am FROM avance_meta am JOIN avance_recomendacion a ON a.avance_id = am.avance_id WHERE a.version_informe_id = ?', [id]);
      const originales = ids.avances.map((a) => a.id);
      if (originales.length) await dataSource.query('DELETE FROM avance_recomendacion WHERE version_informe_id = ? AND avance_id NOT IN (?)', [id, originales]);
      for (const a of ids.avances) await dataSource.query('UPDATE avance_recomendacion SET porcentaje = ?, observaciones = ? WHERE avance_id = ?', [a.porcentaje, a.observaciones, a.id]);
      await dataSource.query("UPDATE version_informe SET estado = 'BORRADOR', enviado_en = NULL, aprobado_en = NULL WHERE version_informe_id = ?", [id]);
      await dataSource.query('UPDATE ciclo_acreditacion SET vigencia_fin = ? WHERE ciclo_id = ?', [vigenciaFin, cicloId]);
    }
    if (app) await app.close();
  });

  it('"Iniciar informe del semestre" devuelve el del semestre en curso si ya existe', async () => {
    const { body: mio } = await como(economia).get('/informes/mio').expect(200);
    expect(mio).toMatchObject({ planAprobado: true, periodo: { nombre: '2027-1' } });
    expect(mio.informe.id).toBe(id);
    const { body } = await como(economia).post(`/ciclos/${cicloId}/informes`).expect(201);
    expect(body.id).toBe(id);
    // Otra licenciatura no puede iniciar en este ciclo; el Administrador no captura.
    await como(derecho).post(`/ciclos/${cicloId}/informes`).expect(404);
    await como(admin).post(`/ciclos/${cicloId}/informes`).expect(403);
  });

  it('el % se escribe con teclado: solo enteros de 0 a 100', async () => {
    for (const porcentaje of [50.5, -1, 101, '50']) await como(economia).put(ruta(3), porMetas(3, porcentaje)).expect(400);
    // D25: con metas el total no se escribe; se pide el % de cada meta.
    const sinMetas = await como(economia).put(ruta(3), { porcentaje: 30 }).expect(400);
    expect(sinMetas.body.message).toContain('Captura el % de avance de cada meta de la recomendación 3');
    await como(economia).put(`/informes/${id}/avances/999999999`, { porcentaje: 10 }).expect(404);
    await como(derecho).put(ruta(3), { porcentaje: 10 }).expect(404);
  });

  it('una evidencia necesita primero el % de su recomendación', async () => {
    const r = await como(economia).post(ruta(3, '/enlaces'), { url: 'https://www.acatlan.unam.mx/' }).expect(400);
    expect(r.body.message).toContain('Captura primero el % de avance de la recomendación 3');
  });

  it('guarda % y observaciones (también la Auxiliar) y lo registra campo por campo', async () => {
    const { body } = await como(auxiliar).put(ruta(3), { ...porMetas(3, 30), observaciones: 'Dos artículos en dictamen.' }).expect(200);
    expect(body.avances[2]).toMatchObject({ porcentaje: 30, calculadoPorMetas: true, observaciones: 'Dos artículos en dictamen.', evidenciaObligatoria: false });
    expect(body.avances[2].metas[0]).toMatchObject({ porcentaje: 30, peso: 100 });
    expect(body.conAvance).toBe(3);
    const registros: Array<{ campo: string; valor_nuevo: string; rol_codigo: string }> = await dataSource.query(
      "SELECT campo, valor_nuevo, rol_codigo FROM registro_auditoria WHERE entidad = 'avance_recomendacion' AND entidad_id = ? ORDER BY auditoria_id DESC LIMIT 3",
      [avance(3).recomendacionId],
    );
    expect(registros.map((r) => r.campo).sort()).toEqual(['avance por meta · Informe 2027-1', 'observaciones · Informe 2027-1', 'porcentaje · Informe 2027-1']);
    expect(registros.find((r) => r.campo.startsWith('avance por meta'))?.valor_nuevo).toBe('Meta 1: 30 %');
    expect(registros.every((r) => r.rol_codigo === 'AUXILIAR')).toBe(true);
  });

  it('D25: con varias metas el total se calcula ponderado y solo llega a 100 con todas al 100 %', async () => {
    const recomendacionId = avance(3).recomendacionId;
    await dataSource.query('UPDATE meta SET porcentaje_esperado = 30 WHERE meta_id = ?', [avance(3).metas[0]!.id]);
    const [{ esperado }] = await dataSource.query('SELECT porcentaje_esperado AS esperado FROM meta WHERE meta_id = ?', [avance(3).metas[0]!.id]);
    const insertada = await dataSource.query(
      "INSERT INTO meta (recomendacion_id, descripcion, fecha_compromiso, porcentaje_esperado, orden) VALUES (?, 'Publicar 2 artículos', NULL, 70, 99)",
      [recomendacionId],
    );
    try {
      const { body: antes } = await como(economia).get(`/informes/${id}`).expect(200);
      const metas: Array<{ id: string; peso: number }> = antes.avances[2].metas;
      expect(metas.map((m) => m.peso)).toEqual([30, 70]);
      const cuerpo = (a: number, b: number) => ({ metas: [{ metaId: metas[0]!.id, porcentaje: a }, { metaId: metas[1]!.id, porcentaje: b }] });
      expect((await como(economia).put(ruta(3), cuerpo(100, 50)).expect(200)).body.avances[2].porcentaje).toBe(65);
      expect((await como(economia).put(ruta(3), cuerpo(100, 99)).expect(200)).body.avances[2].porcentaje).toBe(99);
      // Falta una meta: 400.
      await como(economia).put(ruta(3), { metas: [{ metaId: metas[0]!.id, porcentaje: 100 }] }).expect(400);
    } finally {
      await dataSource.query('DELETE FROM meta WHERE meta_id = ?', [insertada.insertId]);
      await dataSource.query('UPDATE meta SET porcentaje_esperado = ? WHERE meta_id = ?', [esperado, avance(3).metas[0]!.id]);
      // Deja la recomendación 3 como la prueba anterior (30 %) para las siguientes.
      await como(economia).put(ruta(3), { ...porMetas(3, 30), observaciones: 'Dos artículos en dictamen.' }).expect(200);
    }
  });

  it('no deja enviar si una recomendación al 100 % no tiene evidencia', async () => {
    const r = await como(economia).post(`/informes/${id}/enviar`).expect(400);
    expect(r.body.message).toContain('Recomendación 1: falta al menos una evidencia (está al 100 %)');
  });

  it('acepta enlaces http(s) y archivos PDF; rechaza tipos y contenidos no permitidos', async () => {
    await como(economia).post(ruta(1, '/enlaces'), { url: 'ftp://servidor/acta.pdf' }).expect(400);
    const enlace = await como(economia).post(ruta(1, '/enlaces'), { url: 'https://www.acatlan.unam.mx/egresados', nombre: 'Tablero de egresados' }).expect(201);
    expect(enlace.body.avances[0].evidencias).toEqual([expect.objectContaining({ origen: 'URL', nombre: 'Tablero de egresados', externo: true })]);

    const pdf = await subir(economia, 1, 'Reporte del sistema.pdf', pdfDeEjemplo('Reporte del sistema')).expect(201);
    const archivo = pdf.body.avances[0].evidencias.find((e: Evidencia) => e.origen === 'ARCHIVO');
    expect(archivo).toMatchObject({ nombre: 'Reporte del sistema.pdf', externo: false });
    const descarga = await como(admin).get(archivo.enlace).responseType('blob').expect(200);
    expect((descarga.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // Una foto .jpg se convierte a PDF en el propio backend (sin LibreOffice).
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x02, 0x03, 0x01, 0x11, 0x00, 0xff, 0xd9]);
    const foto = await subir(economia, 1, 'Foto del aula.jpg', jpeg).expect(201);
    const imagen = foto.body.avances[0].evidencias.find((e: Evidencia) => e.nombre === 'Foto del aula.jpg');
    const pdfFoto = await como(admin).get(imagen.enlace).responseType('blob').expect(200);
    expect((pdfFoto.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    await subir(economia, 1, 'rota.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xd9])).expect(415);

    await subir(economia, 1, 'programa.exe', Buffer.from('MZ ejecutable')).expect(415);
    await subir(economia, 1, 'disfrazado.pdf', Buffer.from([0x50, 0x4b, 0x03, 0x04])).expect(415);
    await api().post(`/api${ruta(1, '/evidencias')}`).set('Authorization', `Bearer ${economia}`).expect(400);
  });

  it('un archivo de Office se convierte a PDF, o responde 503 si el servidor no tiene LibreOffice', async () => {
    // .docx mínimo: es un ZIP (firma PK); sin LibreOffice la API pide reintentar o usar un enlace.
    const r = await subir(economia, 2, 'acta.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
    expect([201, 503]).toContain(r.status);
    if (r.status === 503) expect(r.body.message).toContain('enlace');
  });

  it('quitar una evidencia borra el registro pero conserva el archivo en la carpeta', async () => {
    const { body } = await como(economia).get(`/informes/${id}`).expect(200);
    const archivo = body.avances[0].evidencias.find((e: Evidencia) => e.origen === 'ARCHIVO');
    const [fila] = await dataSource.query('SELECT ubicacion FROM evidencia WHERE evidencia_id = ?', [archivo.id]);
    const quitada = await como(economia).del(`/evidencias/${archivo.id}`).expect(200);
    expect(quitada.body.avances[0].evidencias.some((e: Evidencia) => e.id === archivo.id)).toBe(false);
    expect(existsSync(join(process.env.CARPETAS_DIR ?? 'storage', ...String(fila.ubicacion).split('/').filter(Boolean)))).toBe(true);
    await como(derecho).del(`/evidencias/${archivo.id}`).expect(404);
  });

  it('envía a revisión, avisa a los Administradores (HU-11) y bloquea la edición', async () => {
    const { body } = await como(economia).post(`/informes/${id}/enviar`).expect(200);
    expect(body).toMatchObject({ estado: 'EN_REVISION', editable: false, bloqueo: 'EN_REVISION' });
    expect(body.enviadoEn).toEqual(expect.any(String));
    const avisos = await como(admin).get('/notificaciones').expect(200);
    expect(avisos.body[0]).toMatchObject({ titulo: 'Informe de seguimiento por revisar', enlace: '/admin/informes' });
    expect(avisos.body[0].descripcion).toContain('Economía envió su informe de seguimiento 2027-1');
    await como(economia).put(ruta(2), { porcentaje: 60 }).expect(409);
    await como(economia).post(ruta(2, '/enlaces'), { url: 'https://www.acatlan.unam.mx/' }).expect(409);
  });

  it('devuelto, la coordinación corrige y reenvía; aprobado, ya no puede editar', async () => {
    await como(admin).post(`/informes/${id}/devolver`, { motivo: 'Precisa el avance 2', observaciones: [{ recomendacionId: avance(2).recomendacionId, comentario: 'Sube el acta.' }] }).expect(200);
    const corregido = await como(economia).put(ruta(2), porMetas(2, 60)).expect(200);
    expect(corregido.body.avances[1]).toMatchObject({ porcentaje: 60, observacionRevision: 'Sube el acta.' });
    await como(economia).post(`/informes/${id}/enviar`).expect(200);
    await como(admin).post(`/informes/${id}/validar`).expect(200);
    const r = await como(economia).put(ruta(2), { porcentaje: 70 }).expect(409);
    expect(r.body.message).toContain('aprobado');
  });

  it('D26: con el informe validado, la coordinación inicia uno de seguimiento solo con las pendientes', async () => {
    const { body: validado } = await como(economia).get(`/informes/${id}`).expect(200);
    const pendientes = (validado.avances as Avance[]).filter((a) => (a.porcentaje ?? 0) < 100);
    expect(pendientes.length).toBeGreaterThan(0);
    const { body: mio } = await como(economia).get('/informes/mio').expect(200);
    expect(mio.seguimiento).toEqual({ disponible: true, pendientes: pendientes.length, motivo: null });

    // Solo Captura y Auxiliar de la propia licenciatura.
    await como(admin).post(`/ciclos/${cicloId}/informes/seguimiento`).expect(403);
    await como(derecho).post(`/ciclos/${cicloId}/informes/seguimiento`).expect(404);

    const { body: seg } = await como(economia).post(`/ciclos/${cicloId}/informes/seguimiento`).expect(201);
    try {
      expect(seg).toMatchObject({ numero: 2, titulo: '2027-1 · Seguimiento 2', soloPendientes: true, estado: 'BORRADOR', editable: true, recomendaciones: pendientes.length });
      // Mismos números que en el plan y el último % como punto de partida (sin evidencias ni observaciones).
      expect(seg.avances.map((a: Avance) => [a.numero, a.porcentaje])).toEqual(pendientes.map((a) => [a.numero, a.porcentaje]));
      expect(seg.avances.every((a: Avance) => a.evidencias.length === 0)).toBe(true);

      // Una recomendación que ya estaba al 100 % no forma parte del informe de seguimiento.
      const completa = (validado.avances as Avance[]).find((a) => a.porcentaje === 100);
      if (completa) {
        await como(economia).put(`/informes/${seg.id}/avances/${completa.recomendacionId}`, { metas: completa.metas.map((m) => ({ metaId: m.id, porcentaje: 100 })) }).expect(404);
      }
      const primera = pendientes[0]!;
      const { body: editado } = await como(economia)
        .put(`/informes/${seg.id}/avances/${primera.recomendacionId}`, { metas: primera.metas.map((m) => ({ metaId: m.id, porcentaje: 90 })) })
        .expect(200);
      expect(editado.avances[0].porcentaje).toBe(90);

      // Ahora la pantalla muestra el de seguimiento; no se puede iniciar otro hasta enviarlo y que se valide.
      const { body: despues } = await como(economia).get('/informes/mio').expect(200);
      expect(despues.informe.id).toBe(seg.id);
      expect(despues.anteriores.some((r: { id: string }) => r.id === id)).toBe(true);
      expect(despues.seguimiento.disponible).toBe(false);
      expect(despues.seguimiento.motivo).toContain('Termina y envía primero el informe 2027-1 · Seguimiento 2');
      const otro = await como(economia).post(`/ciclos/${cicloId}/informes/seguimiento`).expect(409);
      expect(otro.body.message).toContain('Termina y envía');
      // "Iniciar informe del semestre" devuelve el más reciente.
      expect((await como(economia).post(`/ciclos/${cicloId}/informes`).expect(201)).body.id).toBe(seg.id);
      // El informe anterior no se reabre mientras exista uno de seguimiento posterior.
      const reabrir = await como(admin).post(`/informes/${id}/reabrir`, { motivo: 'Prueba de reapertura' }).expect(409);
      expect(reabrir.body.message).toContain('seguimiento posterior');
    } finally {
      const [fila] = await dataSource.query('SELECT informe_id FROM version_informe WHERE version_informe_id = ?', [seg.id]);
      await dataSource.query('DELETE FROM avance_recomendacion WHERE version_informe_id = ?', [seg.id]);
      await dataSource.query('DELETE FROM version_informe WHERE version_informe_id = ?', [seg.id]);
      await dataSource.query('DELETE FROM informe WHERE informe_id = ?', [fila.informe_id]);
    }
  });

  it('con el ciclo cerrado la coordinación no puede guardar, subir ni enviar', async () => {
    await como(admin).post(`/informes/${id}/reabrir`, { motivo: 'Prueba de ciclo cerrado' }).expect(200);
    await dataSource.query('UPDATE ciclo_acreditacion SET vigencia_fin = ? WHERE ciclo_id = ?', ['2025-01-01', cicloId]);
    try {
      const r = await como(economia).put(ruta(2), { porcentaje: 80 }).expect(409);
      expect(r.body.message).toContain('El ciclo de acreditación ha finalizado');
      await como(economia).post(ruta(2, '/enlaces'), { url: 'https://www.acatlan.unam.mx/' }).expect(409);
      await como(economia).post(`/informes/${id}/enviar`).expect(409);
      await como(economia).post(`/ciclos/${cicloId}/informes`).expect(409);
    } finally {
      await dataSource.query('UPDATE ciclo_acreditacion SET vigencia_fin = ? WHERE ciclo_id = ?', [vigenciaFin, cicloId]);
    }
  });
});
