// D22 · Reglas puras de la herramienta de base de datos (npm run base): nombres, respaldos y esquema inicial.
// No tocan disco ni contenedores para poder probarlas sin MariaDB (base-reglas.spec.ts).

/** Nombres de base que aceptamos: letras, números y guion bajo. Así nunca se puede inyectar nada en un comando. */
export const esNombreBaseValido = (base: string) => /^[A-Za-z0-9_]{1,64}$/.test(base);

const dosDigitos = (n: number) => String(n).padStart(2, '0');

/** Sello de fecha local para el nombre del respaldo: AAAAMMDD-HHMMSS. */
export const selloRespaldo = (d: Date) =>
  `${d.getFullYear()}${dosDigitos(d.getMonth() + 1)}${dosDigitos(d.getDate())}-${dosDigitos(d.getHours())}${dosDigitos(d.getMinutes())}${dosDigitos(d.getSeconds())}`;

export const nombreRespaldo = (base: string, fecha: Date) => `${base}-${selloRespaldo(fecha)}.sql`;

/** Acepta el formato anterior (HHMM) y el actual (HHMMSS). */
const PATRON_RESPALDO = /^(.+)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})?\.sql$/;

export type RespaldoListado = { archivo: string; base: string; fecha: Date };

/** Respaldos de `base` entre los nombres de archivo dados, del más reciente al más antiguo. */
export const respaldosDeBase = (archivos: string[], base: string): RespaldoListado[] =>
  archivos
    .map((archivo) => {
      const m = PATRON_RESPALDO.exec(archivo);
      if (!m || m[1] !== base) return null;
      const [, , a, mes, d, h, min, s] = m;
      return { archivo, base, fecha: new Date(Number(a), Number(mes) - 1, Number(d), Number(h), Number(min), Number(s ?? 0)) };
    })
    .filter((r): r is RespaldoListado => r !== null)
    .sort((x, y) => y.fecha.getTime() - x.fecha.getTime() || y.archivo.localeCompare(x.archivo));

/**
 * Base que contiene un volcado de mariadb-dump hecho con --databases (como npm run respaldo), leyendo su inicio.
 * Devuelve null si el archivo no dice a qué base pertenece: no lo restauramos a ciegas.
 */
export const baseDelRespaldo = (inicio: string): string | null => {
  const actual = /^-- Current Database: `([^`]+)`/m.exec(inicio);
  if (actual) return actual[1];
  const crear = /^CREATE DATABASE (?:\/\*!\d+ IF NOT EXISTS\*\/ |IF NOT EXISTS )?`([^`]+)`/m.exec(inicio);
  return crear ? crear[1] : null;
};

/**
 * Adapta db/ssm_mariadb.sql (escrito para la base `ssm`) a otra base, por ejemplo ssm_pruebas.
 * Solo cambia la creación y el USE iniciales; falla si el archivo ya no tiene esa forma, para no crear tablas en otra base.
 */
export const esquemaParaBase = (sql: string, base: string) => {
  if (!esNombreBaseValido(base)) throw new Error(`"${base}" no es un nombre de base válido.`);
  const crear = /^CREATE DATABASE IF NOT EXISTS ssm\b/m;
  const usar = /^USE ssm;/m;
  if (!crear.test(sql) || !usar.test(sql)) throw new Error('db/ssm_mariadb.sql ya no empieza con "CREATE DATABASE IF NOT EXISTS ssm" y "USE ssm;". Revisa el archivo.');
  if (/^\s*USE\s+(?!ssm;)/im.test(sql)) throw new Error('db/ssm_mariadb.sql cambia de base a la mitad (otro USE). Revisa el archivo.');
  return sql.replace(crear, `CREATE DATABASE IF NOT EXISTS ${base}`).replace(usar, `USE ${base};`);
};

/** Lo que la persona debe escribir para confirmar una operación que borra datos: el nombre exacto de la base. */
export const confirmacionValida = (escrito: string, base: string) => escrito.trim() === base;

/** Nombre de la carpeta donde se apartan las evidencias al reiniciar: junto a la original, con el mismo sello del respaldo. */
export const carpetaApartada = (carpeta: string, fecha: Date) => `${carpeta.replace(/[\\/]+$/, '')}-antes-${selloRespaldo(fecha)}`;

const DOMINIOS_DEL_ESQUEMA = ['acatlan.unam.mx', 'pcpuma.acatlan.unam.mx'];

/**
 * El CHECK ck_usuario_correo_institucional de db/ssm_mariadb.sql solo acepta los dominios de la FES. Una base de pruebas
 * que permite otros (DOMINIOS_PERMITIDOS, p. ej. gmail.com para el equipo) necesita el CHECK con esos mismos dominios,
 * o el seed no puede crear sus cuentas. Devuelve el SQL que lo ajusta, o null si el .env usa los dominios del esquema.
 */
export const ajusteDominios = (dominios: string[]): string | null => {
  const unicos = [...new Set(dominios.map((d) => d.trim().toLowerCase()).filter(Boolean))];
  if (unicos.length === 0) return null;
  const invalido = unicos.find((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
  if (invalido) throw new Error(`DOMINIOS_PERMITIDOS trae un dominio no válido: "${invalido}".`);
  const iguales = unicos.length === DOMINIOS_DEL_ESQUEMA.length && unicos.every((d) => DOMINIOS_DEL_ESQUEMA.includes(d));
  if (iguales) return null;
  const alternativas = unicos.map((d) => d.replace(/\./g, '[.]')).join('|');
  return [
    '',
    '-- Ajuste de la herramienta de base (D22): CHECK con los dominios de DOMINIOS_PERMITIDOS.',
    'ALTER TABLE usuario DROP CONSTRAINT ck_usuario_correo_institucional;',
    `ALTER TABLE usuario ADD CONSTRAINT ck_usuario_correo_institucional CHECK (correo REGEXP '(?i)^[a-z0-9._%+-]+@(${alternativas})$');`,
    '',
  ].join('\n');
};
