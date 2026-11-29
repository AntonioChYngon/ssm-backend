// Scripts (seed y drive:sincronizar) · el mismo proveedor de carpetas que usa el backend, según CARPETAS_PROVEEDOR.
import { crearCarpetasDrive } from '../modules/planes/drive';
import { type AlmacenEvidencias, almacenLocal } from './evidencias-ejemplo';

export const usaDrive = () => (process.env.CARPETAS_PROVEEDOR ?? 'local') === 'drive';

export const almacenDeEvidencias = (): AlmacenEvidencias => {
  if (!usaDrive()) return almacenLocal(process.env.CARPETAS_DIR ?? 'storage');
  const drive = crearCarpetasDrive((clave) => process.env[clave]);
  return {
    descripcion: `Google Drive (${process.env.DRIVE_CARPETA_RAIZ?.trim() || 'SSM'})`,
    existe: (ubicacion) => drive.existe(ubicacion),
    escribir: async (ubicacion, contenido) => {
      await drive.escribirEn(ubicacion, contenido);
    },
  };
};
