import {
  ajusteDominios,
  baseDelRespaldo,
  carpetaApartada,
  confirmacionValida,
  esNombreBaseValido,
  esquemaParaBase,
  nombreRespaldo,
  respaldosDeBase,
  selloRespaldo,
} from './base-reglas';

describe('Herramienta de base de datos (D22)', () => {
  const fecha = new Date(2026, 11, 1, 9, 5, 7);

  it('solo acepta nombres de base simples', () => {
    expect(esNombreBaseValido('ssm_pruebas')).toBe(true);
    expect(esNombreBaseValido('ssm; DROP DATABASE ssm')).toBe(false);
    expect(esNombreBaseValido('ssm`')).toBe(false);
    expect(esNombreBaseValido('')).toBe(false);
  });

  it('nombra los respaldos con fecha y hora hasta los segundos', () => {
    expect(selloRespaldo(fecha)).toBe('20261201-090507');
    expect(nombreRespaldo('ssm_pruebas', fecha)).toBe('ssm_pruebas-20261201-090507.sql');
  });

  it('lista solo los respaldos de la base pedida, del más reciente al más antiguo', () => {
    const lista = respaldosDeBase(
      ['ssm-20261201-1000.sql', 'ssm_pruebas-20261130-2200.sql', 'ssm_pruebas-20261201-090507.sql', 'notas.txt', 'ssm_pruebas-20261201-0905.sql'],
      'ssm_pruebas',
    );
    expect(lista.map((r) => r.archivo)).toEqual(['ssm_pruebas-20261201-090507.sql', 'ssm_pruebas-20261201-0905.sql', 'ssm_pruebas-20261130-2200.sql']);
    expect(lista[0].fecha.getSeconds()).toBe(7);
  });

  it('no confunde ssm con ssm_pruebas al listar', () => {
    expect(respaldosDeBase(['ssm_pruebas-20261201-1000.sql'], 'ssm')).toEqual([]);
  });

  it('reconoce la base de un volcado de mariadb-dump --databases', () => {
    const volcado = '-- MariaDB dump 10.19\n--\n-- Current Database: `ssm_pruebas`\n--\n\nCREATE DATABASE /*!32312 IF NOT EXISTS*/ `ssm_pruebas` /*!40100 DEFAULT CHARACTER SET utf8mb4 */;\n\nUSE `ssm_pruebas`;\n';
    expect(baseDelRespaldo(volcado)).toBe('ssm_pruebas');
    expect(baseDelRespaldo('CREATE DATABASE /*!32312 IF NOT EXISTS*/ `ssm`;')).toBe('ssm');
    expect(baseDelRespaldo('INSERT INTO usuario VALUES (1);')).toBeNull();
  });

  describe('esquema inicial para otra base', () => {
    const esquema = '-- Esquema SSM\nCREATE DATABASE IF NOT EXISTS ssm CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\nUSE ssm;\n\nCREATE TABLE usuario (id INT); -- ssm_pruebas no se toca aquí\n';

    it('cambia solo la creación y el USE iniciales', () => {
      const adaptado = esquemaParaBase(esquema, 'ssm_pruebas');
      expect(adaptado).toContain('CREATE DATABASE IF NOT EXISTS ssm_pruebas CHARACTER SET utf8mb4');
      expect(adaptado).toContain('\nUSE ssm_pruebas;\n');
      expect(adaptado).toContain('CREATE TABLE usuario (id INT);');
    });

    it('con la base ssm deja el esquema igual', () => {
      expect(esquemaParaBase(esquema, 'ssm')).toBe(esquema);
    });

    it('se niega si el archivo ya no tiene la forma esperada o cambia de base', () => {
      expect(() => esquemaParaBase('CREATE TABLE x (id INT);', 'ssm_pruebas')).toThrow(/ya no empieza/);
      expect(() => esquemaParaBase(`${esquema}USE otra;\n`, 'ssm_pruebas')).toThrow(/otro USE/);
      expect(() => esquemaParaBase(esquema, 'ssm;x')).toThrow(/no es un nombre/);
    });
  });

  it('exige el nombre exacto de la base para confirmar', () => {
    expect(confirmacionValida(' ssm_pruebas ', 'ssm_pruebas')).toBe(true);
    expect(confirmacionValida('si', 'ssm_pruebas')).toBe(false);
    expect(confirmacionValida('', 'ssm_pruebas')).toBe(false);
    expect(confirmacionValida('SSM_PRUEBAS', 'ssm_pruebas')).toBe(false);
  });

  it('aparta las evidencias junto a la carpeta original con el sello del respaldo', () => {
    expect(carpetaApartada('G:/My Drive/SSM-pruebas/', fecha)).toBe('G:/My Drive/SSM-pruebas-antes-20261201-090507');
    expect(carpetaApartada('C:\\SSM\\storage', fecha)).toBe('C:\\SSM\\storage-antes-20261201-090507');
  });

  describe('CHECK de dominios de correo', () => {
    it('no cambia nada con los dominios de la FES, en cualquier orden', () => {
      expect(ajusteDominios(['pcpuma.acatlan.unam.mx', 'ACATLAN.unam.mx'])).toBeNull();
      expect(ajusteDominios([])).toBeNull();
    });

    it('ajusta el CHECK cuando la base de pruebas acepta otros dominios', () => {
      const sql = ajusteDominios(['acatlan.unam.mx', 'pcpuma.acatlan.unam.mx', 'gmail.com']) ?? '';
      expect(sql).toContain('DROP CONSTRAINT ck_usuario_correo_institucional;');
      expect(sql).toContain("@(acatlan[.]unam[.]mx|pcpuma[.]acatlan[.]unam[.]mx|gmail[.]com)$'");
    });

    it('rechaza dominios que podrían romper el SQL', () => {
      expect(() => ajusteDominios(["gmail.com')--"])).toThrow(/no válido/);
      expect(() => ajusteDominios(['localhost'])).toThrow(/no válido/);
    });
  });
});
