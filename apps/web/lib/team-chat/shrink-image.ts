/**
 * Photos are shrunk on the sender's device before they are sent (2 Nov 2026),
 * as WhatsApp does: a phone photo is 3–8 MB and 4000 px across, and a chat
 * needs neither. The longest side becomes 1600 px at JPEG quality 0.82, plus a
 * 320 px preview the thread shows at once while the full photo loads.
 * Spec: docs/superpowers/specs/2026-11-02-staff-chat-whatsapp-design.md §3
 */

export const SHRINK = { longest: 1600, quality: 0.82, previewLongest: 320 } as const;

/** The size that fits within `longest` on its longer side, never enlarged. Pure. */
export function fitWithin(width: number, height: number, longest: number): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The picture, read by the fastest way this browser has, then the slower ones
 * (19 Dec 2026, "uploading photo ... some error"): createImageBitmap first; an
 * <img> next, which reads what the browser can show but not hand to
 * createImageBitmap (HEIC on an iPhone, older Safari); and last, for an iPhone
 * HEIC photo on Windows or Android, a converter loaded only when one is met.
 */
async function decode(file: Blob): Promise<ImageBitmap | null> {
  const direct = await bitmapOf(file);
  if (direct) return direct;
  const viaImage = await bitmapThroughImage(file);
  if (viaImage) return viaImage;
  if (!looksLikeHeic(file)) return null;
  try {
    const { default: heic2any } = await import("heic2any");
    const converted = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
    const jpeg = Array.isArray(converted) ? converted[0] : converted;
    return jpeg ? ((await bitmapOf(jpeg)) ?? (await bitmapThroughImage(jpeg))) : null;
  } catch {
    return null;
  }
}

async function bitmapOf(file: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file);
  } catch {
    return null;
  }
}

function bitmapThroughImage(file: Blob): Promise<ImageBitmap | null> {
  if (typeof Image === "undefined" || typeof URL === "undefined") return Promise.resolve(null);
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const img = new Image();
    const done = (bitmap: ImageBitmap | null) => {
      URL.revokeObjectURL(url);
      resolve(bitmap);
    };
    img.onload = () => {
      createImageBitmap(img).then(done, () => done(null));
    };
    img.onerror = () => done(null);
    img.src = url;
  });
}

/** An iPhone photo kept as HEIC: by its type, or by its name when the browser gives no type. */
export function looksLikeHeic(file: Blob): boolean {
  const type = (file.type || "").toLowerCase();
  if (type === "image/heic" || type === "image/heif") return true;
  const name = "name" in file && typeof (file as File).name === "string" ? (file as File).name.toLowerCase() : "";
  return name.endsWith(".heic") || name.endsWith(".heif");
}

function drawJpeg(image: ImageBitmap, longest: number, quality: number): Promise<{ blob: Blob; width: number; height: number } | null> {
  const size = fitWithin(image.width, image.height, longest);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  // JPEG has no transparency: a PNG screenshot's clear areas become white, not black.
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(image, 0, 0, size.width, size.height);
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob ? { blob, ...size } : null), "image/jpeg", quality)
  );
}

/** A unit's photo for the portals (portal listings, 7 Nov 2026): longest side 2048 px, JPEG quality 0.85. */
export const PORTAL_PHOTO = { longest: 2048, quality: 0.85 } as const; // the size rule is bigEnoughForPortals in @nexus/shared

/** The photo as one JPEG fitting within `longest`, or null when this browser cannot read it. */
export async function shrinkTo(file: Blob, longest: number, quality: number): Promise<{ blob: Blob; width: number; height: number } | null> {
  const image = await decode(file);
  if (!image) return null;
  try {
    return await drawJpeg(image, longest, quality);
  } finally {
    image.close();
  }
}

/**
 * The photo to send and its preview, or null when this browser cannot read the
 * picture (an old HEIC on a desktop, say) — the caller then offers it as a
 * document instead. A GIF is sent as it is, so it keeps moving.
 */
export async function shrinkImage(
  file: File
): Promise<{ blob: Blob; preview: Blob; width: number; height: number } | null> {
  const image = await decode(file);
  if (!image) return null;
  try {
    const preview = await drawJpeg(image, SHRINK.previewLongest, 0.7);
    if (!preview) return null;
    if (file.type === "image/gif") {
      return { blob: file, preview: preview.blob, width: image.width, height: image.height };
    }
    const full = await drawJpeg(image, SHRINK.longest, SHRINK.quality);
    if (!full) return null;
    return { blob: full.blob, preview: preview.blob, width: full.width, height: full.height };
  } finally {
    image.close();
  }
}
