import { BadRequestException } from '@nestjs/common';
import {
  coincideArea,
  estadoCumplimiento,
  estadoEntrega,
  estadoMeta,
  type EventoCalendario,
  leerClaveRecordatorio,
  leerTipos,
  ordenarEventos,
  periodosEntre,
  rangoConsulta,
} from './reglas';

const HOY = '2026-11-29';

describe('Calendario del ciclo (D20)', () => {
  it('rango: predeterminado de 30 días atrás a 6 meses adelante, con límite de 400 días', () => {
    expect(rangoConsulta(undefined, undefined, HOY)).toEqual({ desde: '2026-10-30', hasta: '2027-05-28' });
    expect(rangoConsulta('2026-01-01', '2026-12-31', HOY)).toEqual({ desde: '2026-01-01', hasta: '2026-12-31' });
    expect(() => rangoConsulta('2026-12-31', '2026-01-01', HOY)).toThrow(BadRequestException);
    expect(() => rangoConsulta('2026-01-01', '2027-03-01', HOY)).toThrow('400 días');
  });

  it('tipos: todos sin filtro; rechaza los desconocidos', () => {
    expect([...leerTipos(undefined)]).toEqual(['META', 'CUMPLIMIENTO', 'ENTREGA', 'RECORDATORIO', 'CICLO']);
    expect([...leerTipos('meta,ENTREGA')]).toEqual(['META', 'ENTREGA']);
    expect(() => leerTipos('META,FIESTA')).toThrow('FIESTA');
  });

  it('área: compara sin mayúsculas ni acentos; sin área no coincide con un filtro', () => {
    expect(coincideArea('Secretaría Académica', 'secretaria')).toBe(true);
    expect(coincideArea('Unidad de Planeación', 'academica')).toBe(false);
    expect(coincideArea(null, 'secretaria')).toBe(false);
    expect(coincideArea(null, undefined)).toBe(true);
  });

  it('periodos semestrales con corte dentro del rango y de la vigencia (calendario UNAM, D9)', () => {
    expect(periodosEntre('2026-01-01', '2026-12-31', '2024-11-28', '2029-11-28').map((p) => [p.nombre, p.fechaCorte])).toEqual([
      ['2026-1', '2026-01-31'],
      ['2026-2', '2026-07-31'],
    ]);
    // El último periodo se recorta al fin de la vigencia.
    expect(periodosEntre('2029-08-01', '2030-01-31', '2024-11-28', '2029-11-28').map((p) => p.fechaCorte)).toEqual(['2029-11-28']);
    expect(periodosEntre('2031-01-01', '2031-12-31', '2024-11-28', '2029-11-28')).toEqual([]);
  });

  it('estado de metas, cumplimiento y entregas', () => {
    expect(estadoMeta('2026-06-30', 50, 60, HOY)).toBe('CUMPLIDA');
    expect(estadoMeta('2026-06-30', 50, 20, HOY)).toBe('VENCIDA');
    expect(estadoMeta('2027-06-30', 80, 20, HOY)).toBe('PENDIENTE');
    expect(estadoCumplimiento('2026-06-30', 100, HOY)).toBe('CUMPLIDA');
    expect(estadoCumplimiento('2026-06-30', 90, HOY)).toBe('VENCIDA');
    expect(estadoEntrega('2026-07-31', 'APROBADO', HOY)).toBe('ENTREGADA');
    expect(estadoEntrega('2026-07-31', 'BORRADOR', HOY)).toBe('VENCIDA');
    expect(estadoEntrega('2027-01-31', null, HOY)).toBe('PENDIENTE');
  });

  it('claves de recordatorio de HU-10', () => {
    expect(leerClaveRecordatorio('LIMITE:12:2027-06-30')).toEqual({ tipo: 'LIMITE', id: '12' });
    expect(leerClaveRecordatorio('REZAGO:40:2026-06-30:50')).toEqual({ tipo: 'REZAGO', id: '40' });
    expect(leerClaveRecordatorio('OTRA:1')).toBeNull();
  });

  it('ordena por fecha y, el mismo día, lo vencido primero', () => {
    const evento = (id: string, fecha: string, estado: EventoCalendario['estado']): EventoCalendario => ({
      id, fecha, estado, tipo: 'META', titulo: id, detalle: '', licenciaturaId: '1', licenciatura: 'Derecho', cicloId: '1', ciclo: '2024-2029', area: null, numero: 1, enlace: '/',
    });
    const orden = ordenarEventos([evento('c', '2026-07-01', 'PENDIENTE'), evento('b', '2026-06-30', 'CUMPLIDA'), evento('a', '2026-06-30', 'VENCIDA')]);
    expect(orden.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });
});
