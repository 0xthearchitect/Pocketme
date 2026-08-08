import forgejoLogo from './assets/forgejo.png';
import jellyfinLogo from './assets/jellyfin.png';
import n8nLogo from './assets/n8n.png';
import openWebuiLogo from './assets/open-webui.png';
import roundcubeLogo from './assets/Roundcube.webp';
import terrariaLogo from './assets/terraria.png';
import vaultwardenLogo from './assets/vaultwarden-icon-white.svg';

/**
 * Logótipos reais das apps do módulo Services (empacotados pelo Vite). Sem
 * entrada aqui, a app cai num monograma neutro — nunca um emoji. Partilhado
 * entre a loja (ServicesView) e o cartão de serviços do Dashboard.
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

/** Ícone de uma app: o logótipo real quando existe, senão um monograma. Usa as
 *  classes .svc-app-icon / .svc-monogram (styles/services.css, globais). */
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
