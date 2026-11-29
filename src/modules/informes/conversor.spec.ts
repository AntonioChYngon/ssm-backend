import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { binariosLibreOffice, ConversionNoDisponible, ConversorLibreOffice, type EjecutarLibreOffice } from './conversor';

const PDF = Buffer.from('%PDF-1.7\narchivo convertido');
const OFFICE = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

const escribirPdf: EjecutarLibreOffice = async (_binario, argumentos) => {
  const indice = argumentos.indexOf('--outdir');
  await writeFile(join(argumentos[indice + 1]!, 'entrada.pdf'), PDF);
};

describe('HU-07 · conversión automática a PDF', () => {
  it.each(['.docx', '.xlsx', '.pptx'] as const)('convierte %s y devuelve un PDF válido', async (extension) => {
    const ejecutar = jest.fn(escribirPdf);
    const conversor = new ConversorLibreOffice('soffice', 1_000, ejecutar);

    await expect(conversor.convertir(OFFICE, extension)).resolves.toEqual(PDF);
    expect(ejecutar).toHaveBeenCalledTimes(1);
    expect(ejecutar.mock.calls[0]![1]).toEqual(expect.arrayContaining(['--headless', '--convert-to', 'pdf']));
  });

  it('busca otra instalación cuando el binario configurado no existe', async () => {
    const ejecutar = jest.fn<Promise<void>, Parameters<EjecutarLibreOffice>>(async (binario, argumentos, limiteMs) => {
      if (binario === 'ruta-inexistente') {
        const error = new Error('no encontrado') as NodeJS.ErrnoException;
        error.code = 'ENOENT';
        throw error;
      }
      await escribirPdf(binario, argumentos, limiteMs);
    });
    const conversor = new ConversorLibreOffice('ruta-inexistente', 1_000, ejecutar);

    await expect(conversor.convertir(OFFICE, '.docx')).resolves.toEqual(PDF);
    expect(ejecutar.mock.calls[0]![0]).toBe('ruta-inexistente');
    expect(ejecutar.mock.calls[1]![0]).toBe(binariosLibreOffice('ruta-inexistente')[1]);
  });

  it('informa el fallo si LibreOffice no genera un PDF', async () => {
    const conversor = new ConversorLibreOffice('soffice', 1_000, async () => undefined);
    await expect(conversor.convertir(OFFICE, '.pptx')).rejects.toThrow(ConversionNoDisponible);
  });
});
