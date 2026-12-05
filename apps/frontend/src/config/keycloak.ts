import Keycloak from 'keycloak-js';

export interface FrontendKeycloakConfig {
  url: string;
  realm: string;
  clientId: string;
}

export function getFrontendKeycloakConfig(): FrontendKeycloakConfig | null {
  const url = (import.meta.env.VITE_KEYCLOAK_URL as string | undefined)?.trim().replace(/\/+$/, '');
  const realm = (import.meta.env.VITE_KEYCLOAK_REALM as string | undefined)?.trim();
  if (!url || !realm) {
    return null;
  }

  const clientId =
    (import.meta.env.VITE_KEYCLOAK_CLIENT_ID as string | undefined)?.trim() || 'dacs-frontend';

  return { url, realm, clientId };
}

export function isKeycloakEnabled(): boolean {
  return getFrontendKeycloakConfig() !== null;
}

let keycloakInstance: Keycloak | null = null;
let initPromise: Promise<boolean> | null = null;

export function getKeycloakInstance(): Keycloak | null {
  const config = getFrontendKeycloakConfig();
  if (!config) return null;

  if (!keycloakInstance) {
    keycloakInstance = new Keycloak({
      url: config.url,
      realm: config.realm,
      clientId: config.clientId,
    });
  }

  return keycloakInstance;
}

/**
 * Inicializa Keycloak una única vez por carga de página (seguro frente a React StrictMode).
 */
export function initKeycloakOnce(): Promise<boolean> {
  const kc = getKeycloakInstance();
  if (!kc) {
    return Promise.resolve(false);
  }

  if (!initPromise) {
    initPromise = kc.init({
      onLoad: 'check-sso',
      pkceMethod: 'S256',
      checkLoginIframe: false,
    });
  }

  return initPromise;
}
