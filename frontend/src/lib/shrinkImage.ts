/**
 * Reduce una foto antes de subirla (4 dic 2026). La foto original del celular
 * pesa de 3 a 6 MB, y más de 15 MB con la cámara en 50 o 200 megapíxeles: el
 * servidor la rechazaba por tamaño y con poca señal en los parques tardaba
 * mucho o se cortaba. Reducida al lado mayor de 2560 px y calidad 85 % queda
 * en 0,5 a 1 MB y la etiqueta con el serial se sigue leyendo.
 *
 * Si el navegador no puede abrir la imagen (HEIC en Chrome de Android), se
 * manda la original y el servidor la convierte a JPEG. PDF, videos y demás
 * archivos pasan sin tocar. La ubicación y la hora van aparte en la petición y
 * el servidor las pinta en la marca de agua, así que no se pierde nada al
 * quitar el EXIF.
 */
export const MAX_IMAGE_SIDE = 2560;
const QUALITY = 0.85;
/** Por debajo de esto y del tamaño máximo, la foto ya es liviana: va tal cual. */
const LIGHT_BYTES = 1.5 * 1024 * 1024;

export async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.type === "image/svg+xml") return file;
  if (typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap;
  try {
    // `from-image`: la foto sale derecha según su orientación EXIF.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file; // formato que el navegador no abre (HEIC en Android): lo convierte el servidor
  }
  try {
    const lado = Math.max(bitmap.width, bitmap.height);
    if (lado <= MAX_IMAGE_SIDE && file.size <= LIGHT_BYTES) return file;
    const escala = Math.min(1, MAX_IMAGE_SIDE / lado);
    const ancho = Math.round(bitmap.width * escala);
    const alto = Math.round(bitmap.height * escala);
    const canvas = document.createElement("canvas");
    canvas.width = ancho;
    canvas.height = alto;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, ancho, alto);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    if (!blob || blob.size >= file.size) return file;
    const nombre = `${file.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`;
    return new File([blob], nombre, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap.close();
  }
}
