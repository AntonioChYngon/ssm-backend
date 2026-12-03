// Evidencias en .jpg/.jpeg: se convierten a PDF aquí mismo, sin LibreOffice. El JPEG se inserta tal cual en el PDF
// (filtro DCTDecode), así que no pierde calidad ni necesita librerías. La foto se centra en una hoja carta con
// márgenes y se respeta la orientación EXIF de los celulares (una foto vertical no sale acostada).

export class ImagenNoValida extends Error {}

type InfoJpeg = { ancho: number; alto: number; componentes: 1 | 3 | 4; orientacion: number; adobe: boolean };

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Orientación (1-8) de un bloque EXIF (APP1), o 1 si no la trae. */
const orientacionExif = (app1: Buffer): number => {
  if (app1.length < 14 || app1.toString('latin1', 0, 6) !== 'Exif\0\0') return 1;
  const tiff = app1.subarray(6);
  const little = tiff.toString('latin1', 0, 2) === 'II';
  if (!little && tiff.toString('latin1', 0, 2) !== 'MM') return 1;
  const u16 = (o: number) => (little ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (little ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return 1;
  const entradas = u16(ifd);
  for (let i = 0; i < entradas; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) return 1;
    if (u16(e) === 0x0112) {
      const valor = u16(e + 8);
      return valor >= 1 && valor <= 8 ? valor : 1;
    }
  }
  return 1;
};

/** Lee dimensiones, canales y orientación recorriendo los marcadores del JPEG. Falla si no es un JPEG válido. */
export const leerJpeg = (jpeg: Buffer): InfoJpeg => {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new ImagenNoValida('El archivo no es una imagen JPG válida.');
  let orientacion = 1;
  let adobe = false;
  let i = 2;
  while (i + 4 <= jpeg.length) {
    if (jpeg[i] !== 0xff) throw new ImagenNoValida('La imagen JPG está dañada.');
    const marcador = jpeg[i + 1];
    if (marcador === 0xff) {
      i += 1; // relleno
      continue;
    }
    if (marcador === 0xd8 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) {
      i += 2;
      continue;
    }
    const largo = jpeg.readUInt16BE(i + 2);
    if (largo < 2 || i + 2 + largo > jpeg.length) throw new ImagenNoValida('La imagen JPG está dañada.');
    const datos = jpeg.subarray(i + 4, i + 2 + largo);
    if (marcador === 0xe1 && orientacion === 1) orientacion = orientacionExif(datos);
    if (marcador === 0xee && datos.toString('latin1', 0, 5) === 'Adobe') adobe = true;
    if (SOF.has(marcador)) {
      if (datos.length < 6) throw new ImagenNoValida('La imagen JPG está dañada.');
      const alto = datos.readUInt16BE(1);
      const ancho = datos.readUInt16BE(3);
      const componentes = datos[5];
      if (!ancho || !alto) throw new ImagenNoValida('La imagen JPG no tiene tamaño.');
      if (componentes !== 1 && componentes !== 3 && componentes !== 4) throw new ImagenNoValida('El formato de color de la imagen no es compatible.');
      return { ancho, alto, componentes, orientacion, adobe };
    }
    if (marcador === 0xda) break; // empieza la imagen sin haber encontrado tamaño
    i += 2 + largo;
  }
  throw new ImagenNoValida('La imagen JPG está dañada.');
};

const CARTA = { ancho: 612, alto: 792 };
const MARGEN = 36;
const n = (x: number) => Number(x.toFixed(3)).toString();

/**
 * Matriz (cm) que dibuja la imagen ya enderezada en un cuadro de ancho × alto (orientación EXIF 1-8).
 * Las orientaciones 2, 4, 5 y 7 (espejo) también se corrigen.
 */
export const matrizOrientacion = (o: number, w: number, h: number): [number, number, number, number, number, number] => {
  switch (o) {
    case 2: return [-w, 0, 0, h, w, 0];
    case 3: return [-w, 0, 0, -h, w, h];
    case 4: return [w, 0, 0, -h, 0, h];
    case 5: return [0, -h, -w, 0, w, h];
    case 6: return [0, -h, w, 0, 0, h];
    case 7: return [0, h, w, 0, 0, 0];
    case 8: return [0, h, -w, 0, w, 0];
    default: return [w, 0, 0, h, 0, 0];
  }
};

/** Convierte un JPEG en un PDF de una hoja carta con la imagen centrada. */
export const jpegAPdf = (jpeg: Buffer): Buffer => {
  const info = leerJpeg(jpeg);
  const girada = info.orientacion >= 5;
  const anchoVisible = girada ? info.alto : info.ancho;
  const altoVisible = girada ? info.ancho : info.alto;
  // Hoja horizontal si la foto es horizontal: aprovecha mejor el espacio.
  const hoja = anchoVisible > altoVisible ? { ancho: CARTA.alto, alto: CARTA.ancho } : CARTA;
  const escala = Math.min((hoja.ancho - 2 * MARGEN) / anchoVisible, (hoja.alto - 2 * MARGEN) / altoVisible);
  const w = anchoVisible * escala;
  const h = altoVisible * escala;
  const x = (hoja.ancho - w) / 2;
  const y = (hoja.alto - h) / 2;
  const m = matrizOrientacion(info.orientacion, w, h);
  const contenido = `q 1 0 0 1 ${n(x)} ${n(y)} cm ${m.map(n).join(' ')} cm /Im0 Do Q`;

  const espacio = info.componentes === 1 ? '/DeviceGray' : info.componentes === 3 ? '/DeviceRGB' : '/DeviceCMYK';
  // Los JPEG CMYK de Adobe (Photoshop) guardan los canales invertidos.
  const decodificar = info.componentes === 4 && info.adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
  const objetos: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${hoja.ancho} ${hoja.alto}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`),
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${info.ancho} /Height ${info.alto} /ColorSpace ${espacio} /BitsPerComponent 8${decodificar} /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      Buffer.from('\nendstream'),
    ]),
    Buffer.from(`<< /Length ${Buffer.byteLength(contenido)} >>\nstream\n${contenido}\nendstream`),
  ];

  const partes: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const posiciones: number[] = [];
  let largo = partes[0].length;
  objetos.forEach((objeto, indice) => {
    posiciones.push(largo);
    const bloque = Buffer.concat([Buffer.from(`${indice + 1} 0 obj\n`), objeto, Buffer.from('\nendobj\n')]);
    partes.push(bloque);
    largo += bloque.length;
  });
  const xref = [`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`, ...posiciones.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`)].join('');
  partes.push(Buffer.from(`${xref}trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${largo}\n%%EOF\n`));
  return Buffer.concat(partes);
};
