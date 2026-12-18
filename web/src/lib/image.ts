/** R-PHOTO-01: pictures are shrunk by the browser before they are sent (longest side 1024 px, JPEG). */
const MAX_SIDE = 1024;

export async function shrink(picture: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(picture);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('picture not readable'))), 'image/jpeg', 0.85),
  );
}

/** R-PHOTO-02: a picture of the internet, through the server (same origin, so it can be shrunk). */
export async function fetchPicture(url: string): Promise<Blob> {
  const res = await fetch(`/api/photo-proxy?url=${encodeURIComponent(url)}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(String(res.status));
  return res.blob();
}
