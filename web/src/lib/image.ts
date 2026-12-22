/** R-PHOTO-01, R-PHOTO-04: a big picture is shrunk by the browser before it is sent (longest side 1600 px, JPEG). One
 * already light goes as it is: saving it again would only lose quality. The server has the last word. */
const MAX_SIDE = 1600;
const LIGHT = 500 * 1024;
const SENT_AS_IS = ['image/jpeg', 'image/png', 'image/webp'];

export async function shrink(picture: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(picture);
  const side = Math.max(bitmap.width, bitmap.height);
  if (side <= MAX_SIDE && picture.size <= LIGHT && SENT_AS_IS.includes(picture.type)) {
    bitmap.close();
    return picture;
  }
  const scale = Math.min(1, MAX_SIDE / side);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = 'white'; // behind a transparent picture, else black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('picture not readable'))), 'image/jpeg', 0.92),
  );
}

/** R-PHOTO-02: a picture of the internet, through the server (same origin, so it can be shrunk). */
export async function fetchPicture(url: string): Promise<Blob> {
  const res = await fetch(`/api/photo-proxy?url=${encodeURIComponent(url)}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(String(res.status));
  return res.blob();
}
