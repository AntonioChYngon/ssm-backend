// Cuentas del equipo para la base de PRUEBAS (no para producción).
// Uso:  npm run cuentas:pruebas -- "C:/ruta/fuera/del/repo/cuentas-pruebas.json"
//
// El JSON es una lista: [{ "nombre": "Nombre", "correo": "cuenta@pcpuma.acatlan.unam.mx", "rol": "CAPTURA",
//                          "licenciatura": "DER", "contrasena": "..." }]
//   rol: ADMINISTRADOR (sin licenciatura), CAPTURA o AUXILIAR (con la clave de la licenciatura del catálogo).
// Guarden el JSON FUERA del repositorio: trae correos y contraseñas, y el repositorio es público.
//
// Reglas:
// - Solo corre si DB_NAME contiene "prueba": así nunca toca la base normal, que tiene los correos reales de la FES.
// - Usa la misma regla de dominios que el sistema (DOMINIOS_PERMITIDOS).
// - No modifica cuentas que ya existen. Una contraseña que no cumple la regla (8+, mayúscula y número) se guarda
//   como temporal: el sistema pedirá cambiarla al primer acceso.
// - Cada coordinación admite una sola cuenta Captura y una Auxiliar activas (regla del esquema).
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import { Rol } from '../common/enums';
import { esContrasenaSegura, esCorreoInstitucional, leerDominios } from '../modules/auth/dominio';
import { AsignacionUsuario, Coordinacion, ENTIDADES_ACCESO, Licenciatura, Usuario } from './entities';

type CuentaPrueba = { nombre: string; correo: string; rol: string; licenciatura?: string | null; contrasena: string };

const ROLES = new Set<string>([Rol.ADMINISTRADOR, Rol.CAPTURA, Rol.AUXILIAR]);

const main = async () => {
  const ruta = process.argv[2];
  if (!ruta) throw new Error('Indica la ruta del JSON: npm run cuentas:pruebas -- "C:/.../cuentas-pruebas.json"');
  const base = process.env.DB_NAME ?? 'ssm';
  if (!/prueba/i.test(base)) throw new Error(`DB_NAME=${base}: este comando solo corre sobre una base de pruebas (por ejemplo ssm_pruebas).`);
  const cuentas = JSON.parse(readFileSync(ruta, 'utf8').replace(/^\uFEFF/, '')) as CuentaPrueba[];
  if (!Array.isArray(cuentas)) throw new Error('El JSON debe ser una lista de cuentas.');
  const dominios = leerDominios(process.env.DOMINIOS_PERMITIDOS);

  const ds = new DataSource({
    type: 'mariadb',
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: base,
    entities: ENTIDADES_ACCESO,
    synchronize: false,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  await ds.initialize();
  console.log(`Base: ${base}`);

  for (const cuenta of cuentas) {
    const correo = cuenta.correo?.trim().toLowerCase();
    const rol = cuenta.rol?.trim().toUpperCase();
    const etiqueta = `${cuenta.nombre} <${correo}>`;
    try {
      if (!correo || !esCorreoInstitucional(correo, dominios)) throw new Error('el correo no está en DOMINIOS_PERMITIDOS');
      if (!ROLES.has(rol)) throw new Error(`rol "${cuenta.rol}" no válido`);
      if (!cuenta.contrasena) throw new Error('falta la contraseña');

      const mensaje = await ds.transaction(async (tx) => {
        let coordinacionId: string | null = null;
        let licenciatura = '';
        if (rol !== Rol.ADMINISTRADOR) {
          const lic = await tx.findOneBy(Licenciatura, { clave: String(cuenta.licenciatura ?? '').trim().toUpperCase() });
          const coordinacion = lic ? await tx.findOneBy(Coordinacion, { licenciaturaId: lic.id }) : null;
          if (!lic || !coordinacion) throw new Error(`licenciatura "${cuenta.licenciatura}" no está en el catálogo`);
          coordinacionId = coordinacion.id;
          licenciatura = ` · ${lic.nombre}`;
          const ocupada = await tx.findOneBy(AsignacionUsuario, { coordinacionId, rolCodigo: rol as Rol, activa: true });
          const titular = ocupada ? await tx.findOneBy(Usuario, { id: ocupada.usuarioId }) : null;
          if (titular && titular.correo !== correo) throw new Error(`${lic.nombre} ya tiene una cuenta ${rol} (${titular.correo})`);
        }
        const existente = await tx.findOneBy(Usuario, { correo });
        if (existente) return `ya existía; no se modificó${licenciatura}`;
        const temporal = !esContrasenaSegura(cuenta.contrasena);
        const usuario = await tx.save(
          tx.create(Usuario, {
            nombre: cuenta.nombre.trim().slice(0, 120),
            apellido: 'Equipo Algorix',
            correo,
            hashContrasena: await bcrypt.hash(cuenta.contrasena, 12),
            debeCambiarContrasena: temporal,
            activo: true,
          }),
        );
        await tx.insert(AsignacionUsuario, { usuarioId: usuario.id, rolCodigo: rol as Rol, coordinacionId, activa: true });
        return `creada como ${rol}${licenciatura}${temporal ? ' · contraseña temporal: deberá cambiarla al entrar' : ''}`;
      });
      console.log(`✔ ${etiqueta}: ${mensaje}`);
    } catch (error) {
      console.log(`✖ ${etiqueta}: ${(error as Error).message}`);
    }
  }
  await ds.destroy();
};

main().catch((error: unknown) => {
  console.error('✖ No se crearon las cuentas:', error instanceof Error ? error.message : error);
  process.exit(1);
});
