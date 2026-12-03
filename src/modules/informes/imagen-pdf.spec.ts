import { ImagenNoValida, jpegAPdf, leerJpeg, matrizOrientacion } from './imagen-pdf';

/** JPEG mínimo para leer encabezados: SOI, APP1 con EXIF (orientación), SOF0 y EOI. No se decodifica la imagen. */
const jpegDePrueba = (ancho: number, alto: number, componentes: number, orientacion?: number) => {
  const partes: Buffer[] = [Buffer.from([0xff, 0xd8])];
  if (orientacion) {
    const tiff = Buffer.alloc(26);
    tiff.write('MM', 0, 'latin1');
    tiff.writeUInt16BE(42, 2);
    tiff.writeUInt32BE(8, 4);
    tiff.writeUInt16BE(1, 8); // una entrada
    tiff.writeUInt16BE(0x0112, 10);
    tiff.writeUInt16BE(3, 12); // SHORT
    tiff.writeUInt32BE(1, 14);
    tiff.writeUInt16BE(orientacion, 18);
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const largo = Buffer.alloc(2);
    largo.writeUInt16BE(exif.length + 2);
    partes.push(Buffer.from([0xff, 0xe1]), largo, exif);
  }
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 0, 0, 0, componentes, 0x01, 0x11, 0x00]);
  sof.writeUInt16BE(alto, 5);
  sof.writeUInt16BE(ancho, 7);
  partes.push(sof, Buffer.from([0xff, 0xd9]));
  return Buffer.concat(partes);
};

describe('Evidencias · JPG a PDF', () => {
  it('lee tamaño, canales y orientación EXIF', () => {
    expect(leerJpeg(jpegDePrueba(4000, 3000, 3, 6))).toEqual({ ancho: 4000, alto: 3000, componentes: 3, orientacion: 6, adobe: false });
    expect(leerJpeg(jpegDePrueba(800, 600, 1)).orientacion).toBe(1);
  });

  it('rechaza lo que no es JPEG o está dañado', () => {
    expect(() => leerJpeg(Buffer.from('%PDF-1.7'))).toThrow(ImagenNoValida);
    expect(() => leerJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x40]))).toThrow(ImagenNoValida);
    expect(() => leerJpeg(jpegDePrueba(10, 10, 2))).toThrow(/color/);
  });

  it('genera un PDF de una hoja con la imagen tal cual (DCTDecode)', () => {
    const jpeg = jpegDePrueba(300, 400, 3);
    const pdf = jpegAPdf(jpeg);
    const texto = pdf.toString('latin1');
    expect(texto.startsWith('%PDF-1.4')).toBe(true);
    expect(texto).toContain('/Filter /DCTDecode');
    expect(texto).toContain('/MediaBox [0 0 612 792]');
    expect(texto.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf.includes(jpeg)).toBe(true);
  });

  it('usa hoja horizontal para fotos horizontales y respeta la rotación EXIF', () => {
    expect(jpegAPdf(jpegDePrueba(1200, 800, 3)).toString('latin1')).toContain('/MediaBox [0 0 792 612]');
    // Guardada horizontal pero con orientación 6: se ve vertical.
    expect(jpegAPdf(jpegDePrueba(1200, 800, 3, 6)).toString('latin1')).toContain('/MediaBox [0 0 612 792]');
  });

  it('las matrices de orientación llevan la imagen dentro del mismo cuadro', () => {
    for (let o = 1; o <= 8; o++) {
      const [a, b, c, d, e, f] = matrizOrientacion(o, 10, 20);
      const esquinas = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => [a * u + c * v + e, b * u + d * v + f]);
      const xs = esquinas.map((p) => p[0]).sort((x, y) => x - y);
      const ys = esquinas.map((p) => p[1]).sort((x, y) => x - y);
      expect([xs[0], xs[3], ys[0], ys[3]]).toEqual([0, 10, 0, 20]);
    }
  });
});
