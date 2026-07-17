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

/** Lado do avatar guardado, em píxeis. Chega para o maior sítio onde aparece
    (o perfil) num ecrã de alta densidade, e mantém o data URI pequeno. */
const AVATAR_SIZE = 256;
/** Compromisso habitual para fotografia: sem artefactos à vista, poucos KB. */
const AVATAR_QUALITY = 0.85;

/**
 * Prepara um ficheiro escolhido pelo utilizador para servir de avatar: corta
 * ao centro em quadrado e reduz a AVATAR_SIZE, devolvendo um data URI JPEG.
 *
 * É feito aqui, e não no servidor, porque assim o servidor não precisa de
 * biblioteca de imagem e o que viaja e fica guardado é sempre pequeno, venha
 * o ficheiro que vier da câmara.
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

    // Corte ao centro: o lado menor manda, para a foto não sair esticada.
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
  /** null quando há foto — as iniciais são o fallback, não uma legenda. */
  initials: string | null;
}

/** Como desenhar um avatar: a foto quando existe, senão iniciais sobre a cor. */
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
