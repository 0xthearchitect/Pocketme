import forgejoLogo from './assets/forgejo.png';
import jellyfinLogo from './assets/jellyfin.png';
import n8nLogo from './assets/n8n.png';
import openWebuiLogo from './assets/open-webui.png';
import roundcubeLogo from './assets/Roundcube.webp';
import terrariaLogo from './assets/terraria.png';
import vaultwardenLogo from './assets/vaultwarden-icon-white.svg';

/**
 * Real logos for the Services module's apps, bundled by Vite. Without an entry
 * here an app falls back to a neutral monogram — never an emoji. Shared between
 * the store and the dashboard's services card.
 */
export const APP_LOGOS: Record<string, string> = {
  forgejo: forgejoLogo,
  jellyfin: jellyfinLogo,
  n8n: n8nLogo,
  'open-webui': openWebuiLogo,
  roundcube: roundcubeLogo,
  terraria: terrariaLogo,
  vaultwarden: vaultwardenLogo,
};

/** An app's icon: the real logo when present, otherwise a monogram. Uses the
 *  global .svc-app-icon / .svc-monogram classes from styles/services.css. */
export function AppLogo({
  slug,
  name,
  size = 'md',
}: {
  slug: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}): JSX.Element {
  const logo = APP_LOGOS[slug];
  return (
    <span className={`svc-app-icon ${size}`} aria-hidden>
      {logo ? <img src={logo} alt="" /> : <span className="svc-monogram">{name.charAt(0).toUpperCase()}</span>}
    </span>
  );
}
