import { contarSemaforos, type EntradaSemaforo, semaforoDe, UMBRALES_PREDETERMINADOS, umbralesSemaforo } from './semaforo';

const HOY = '2027-03-01';
/** Recomendación con fecha de cumplimiento a 6 meses y una meta del 50 % que vence en febrero. */
const base = (cambios: Partial<EntradaSemaforo> = {}): EntradaSemaforo => ({
  fechaCumplimiento: '2027-09-01',
  metas: [
    { fechaCompromiso: '2027-02-15', porcentajeEsperado: 50 },
    { fechaCompromiso: '2027-06-01', porcentajeEsperado: 80 },
  ],
  avance: 50,
  evidencias: 1,
  ...cambios,
});

describe('Semáforo de riesgo (D19)', () => {
  it('verde: en tiempo y al 100 %', () => {
    expect(semaforoDe(base(), HOY)).toMatchObject({ color: 'VERDE', motivo: 'En tiempo', esperado: 50, avance: 50, diasRestantes: 184 });
    expect(semaforoDe(base({ avance: 100, fechaCumplimiento: '2026-01-01' }), HOY)).toMatchObject({ color: 'VERDE', motivo: 'Cumplida' });
  });

  it('gris: sin fecha, sin metas configuradas o sin avance capturado', () => {
    expect(semaforoDe(base({ fechaCumplimiento: null }), HOY).color).toBe('GRIS');
    expect(semaforoDe(base({ metas: [{ fechaCompromiso: null, porcentajeEsperado: null }] }), HOY).motivo).toBe('Sin metas con fecha y % esperado');
    // Sin avance y sin metas vencidas todavía: no hay con qué medir.
    expect(semaforoDe(base({ avance: null }), '2027-01-10')).toMatchObject({ color: 'GRIS', motivo: 'Sin avance capturado' });
  });

  it('rojo: vencida sin llegar a 100 %', () => {
    expect(semaforoDe(base({ avance: 90 }), '2027-09-03')).toMatchObject({ color: 'ROJO', motivo: 'Venció hace 2 días con 90 %', diasRestantes: -2 });
  });

  it('rojo a partir del umbral de puntos; amarillo justo debajo', () => {
    expect(semaforoDe(base({ avance: 40 }), HOY)).toMatchObject({ color: 'ROJO', motivo: '10 puntos debajo de lo esperado (50 %)' });
    expect(semaforoDe(base({ avance: 41 }), HOY)).toMatchObject({ color: 'AMARILLO', motivo: '9 puntos debajo de lo esperado (50 %)' });
    // Sin avance capturado y con una meta del 50 % ya vencida: rojo, no gris.
    expect(semaforoDe(base({ avance: null }), HOY).color).toBe('ROJO');
  });

  it('amarillo cuando faltan los días del umbral o menos (límite incluido)', () => {
    expect(semaforoDe(base({ avance: 80 }), '2027-08-02')).toMatchObject({ color: 'AMARILLO', diasRestantes: 30 });
    expect(semaforoDe(base({ avance: 80 }), '2027-08-01')).toMatchObject({ color: 'VERDE', diasRestantes: 31 });
    expect(semaforoDe(base({ avance: 80 }), '2027-09-01').motivo).toBe('Vence hoy');
  });

  it('amarillo con avance sin evidencias, salvo que se desactive', () => {
    expect(semaforoDe(base({ evidencias: 0 }), HOY)).toMatchObject({ color: 'AMARILLO', motivo: 'Tiene avance pero ninguna evidencia' });
    expect(semaforoDe(base({ evidencias: 0 }), HOY, { ...UMBRALES_PREDETERMINADOS, sinEvidenciaAmarillo: false }).color).toBe('VERDE');
  });

  it('cuenta por color', () => {
    expect(contarSemaforos([{ color: 'ROJO' }, { color: 'ROJO' }, { color: 'GRIS' }])).toEqual({ ROJO: 2, AMARILLO: 0, VERDE: 0, GRIS: 1 });
  });

  it('lee los umbrales del entorno e ignora valores inválidos', () => {
    expect(umbralesSemaforo({})).toEqual(UMBRALES_PREDETERMINADOS);
    expect(umbralesSemaforo({ SEMAFORO_DIAS_AMARILLO: '15', SEMAFORO_PUNTOS_ROJO: '20', SEMAFORO_SIN_EVIDENCIA_AMARILLO: 'false' })).toEqual({
      diasAmarillo: 15,
      puntosRojo: 20,
      sinEvidenciaAmarillo: false,
    });
    expect(umbralesSemaforo({ SEMAFORO_DIAS_AMARILLO: 'treinta', SEMAFORO_PUNTOS_ROJO: '0' })).toMatchObject({ diasAmarillo: 30, puntosRojo: 10 });
  });
});
