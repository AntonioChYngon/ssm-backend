import { conLimite, enmascararCorreo, estadoGeneral, estadoRecordatorios, estadoRespaldo, mensajeSeguro, TiempoAgotado } from './reglas';

const AHORA = new Date('2026-11-30T15:00:00Z');
const error = (code: string, message: string) => Object.assign(new Error(message), { code });

describe('Panel técnico (D21)', () => {
  it('traduce los errores por su código y nunca repite el texto original', () => {
    const smtp = error('ECONNREFUSED', 'connect ECONNREFUSED 10.0.0.5:587 usuario@servidor.mx');
    expect(mensajeSeguro(smtp)).toBe('Rechazó la conexión: el servicio no está corriendo o el puerto es otro');
    expect(mensajeSeguro(error('EAUTH', 'Invalid login: 535 contraseña'))).toBe('Usuario o contraseña rechazados');
    expect(mensajeSeguro(error('ER_RARO', 'ruta /home/secreta'))).toBe('Error inesperado (código ER_RARO)');
    expect(mensajeSeguro(new Error('C:/Users/anto1/secreto'))).toBe('Error inesperado');
    for (const texto of [mensajeSeguro(smtp), mensajeSeguro(new Error('C:/Users/anto1/secreto'))]) {
      expect(texto).not.toMatch(/10\.0\.0\.5|servidor\.mx|anto1|contraseña:/);
    }
  });

  it('corta una revisión que no responde', async () => {
    await expect(conLimite(new Promise(() => undefined), 20)).rejects.toBeInstanceOf(TiempoAgotado);
    await expect(conLimite(Promise.resolve(5), 20)).resolves.toBe(5);
  });

  it('enmascara destinatarios', () => {
    expect(enmascararCorreo('coordinacion.derecho@acatlan.unam.mx')).toBe('co•••@acatlan.unam.mx');
    expect(enmascararCorreo('sin-arroba')).toBe('•••');
  });

  it('el peor estado manda', () => {
    expect(estadoGeneral(['OK', 'OK'])).toBe('OK');
    expect(estadoGeneral(['OK', 'SIN_CONFIGURAR'])).toBe('ADVERTENCIA');
    expect(estadoGeneral(['ADVERTENCIA', 'ERROR'])).toBe('ERROR');
  });

  it('respaldo: advertencia sin registro o con más de 7 días', () => {
    expect(estadoRespaldo(null, AHORA).estado).toBe('ADVERTENCIA');
    expect(estadoRespaldo('2026-11-30T03:00:00Z', AHORA)).toEqual({ estado: 'OK', detalle: 'Respaldo de hoy.' });
    expect(estadoRespaldo('2026-11-23T15:00:00Z', AHORA).estado).toBe('OK');
    expect(estadoRespaldo('2026-11-22T14:00:00Z', AHORA)).toEqual({ estado: 'ADVERTENCIA', detalle: 'El último respaldo tiene 8 días.' });
  });

  it('recordatorios: desactivados, sin registro, fallidos, atrasados o al día', () => {
    expect(estadoRecordatorios(false, null, AHORA).estado).toBe('SIN_CONFIGURAR');
    expect(estadoRecordatorios(true, null, AHORA).estado).toBe('ADVERTENCIA');
    expect(estadoRecordatorios(true, { fecha: '2026-11-30T14:00:00Z', ok: false }, AHORA).estado).toBe('ERROR');
    expect(estadoRecordatorios(true, { fecha: '2026-11-28T00:00:00Z', ok: true }, AHORA).estado).toBe('ADVERTENCIA');
    expect(estadoRecordatorios(true, { fecha: '2026-11-30T14:00:00Z', ok: true }, AHORA).estado).toBe('OK');
  });
});
