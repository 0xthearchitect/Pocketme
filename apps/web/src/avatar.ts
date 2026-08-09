import type { CSSProperties } from 'react';

export const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';

const PALETTE = ['#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#ef4444', '#6366f1'];

const hash = (s: string): number => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};

/** Cor do avatar: a escolhida pelo utilizador ou uma derivada do nome. */
export const colorFor = (name: string, override?: string | null): string =>
  override || PALETTE[hash(name) % PALETTE.length]!;

export const AVATAR_COLORS = PALETTE;

/** Stored avatar side, in pixels. Enough for the largest place it appears on a
    high-density screen, while keeping the data URI small. */
const AVATAR_SIZE = 256;
/** The usual photographic compromise: no visible artefacts, a few KB. */
const AVATAR_QUALITY = 0.85;

/**
 * Prepara um ficheiro escolhido pelo utilizador para servir de avatar: corta
 * ao centro em quadrado e reduz a AVATAR_SIZE, devolvendo um data URI JPEG.
 *
 * Done here rather than on the server so the server needs no image library, and
 * what travels and is stored stays small whatever the camera produced.
 */
export async function toAvatarDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not read the image');

    // Centre crop: the shorter side wins, so the photo isn't stretched.
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    ctx.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      AVATAR_SIZE,
      AVATAR_SIZE,
    );
    return canvas.toDataURL('image/jpeg', AVATAR_QUALITY);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface AvatarFace {
  style: CSSProperties;
  /** null when there's a photo: initials are the fallback, not a caption. */
  initials: string | null;
}

/** How to draw an avatar: the photo when present, else initials over the colour. */
export const avatarFace = (
  name: string,
  color?: string | null,
  image?: string | null,
): AvatarFace =>
  image
    ? {
        style: { backgroundImage: `url(${image})`, backgroundSize: 'cover', backgroundPosition: 'center' },
        initials: null,
      }
    : { style: { background: colorFor(name, color) }, initials: initialsOf(name) };
