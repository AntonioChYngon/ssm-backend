import { separarAreas, unirAreas } from './areas';

describe('D24 · Varias áreas responsables', () => {
  it('une las áreas en el orden elegido, sin vacías ni repetidas', () => {
    expect(unirAreas(['Secretaría Académica', ' Unidad de Planeación ', '', 'Secretaría Académica'])).toBe('Secretaría Académica; Unidad de Planeación');
    expect(unirAreas([])).toBeNull();
    expect(unirAreas([' '])).toBeNull();
  });

  it('separa el texto guardado; un valor anterior (una sola área) queda como lista de una', () => {
    expect(separarAreas('Secretaría Académica; Unidad de Planeación')).toEqual(['Secretaría Académica', 'Unidad de Planeación']);
    expect(separarAreas('Unidad de Planeación')).toEqual(['Unidad de Planeación']);
    expect(separarAreas(null)).toEqual([]);
    expect(separarAreas(';; ')).toEqual([]);
  });

  it('ida y vuelta sin cambios', () => {
    const areas = ['Coordinación de Economía', 'Departamento de Servicio Social'];
    expect(separarAreas(unirAreas(areas))).toEqual(areas);
  });
});
