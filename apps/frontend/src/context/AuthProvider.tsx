import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AuthContext,
  type AuthContextType,
  type AuthMode,
  type LoginCredentials,
  type RegisterData,
  type UserProfile,
} from './auth-context';
import {
  getKeycloakInstance,
  initKeycloakOnce,
  isKeycloakEnabled,
} from '../config/keycloak';

function buildFallbackProfileFromKeycloak(): UserProfile | null {
  const kc = getKeycloakInstance();
  const parsed = kc?.tokenParsed as
    | {
        sub?: string;
        email?: string;
        preferred_username?: string;
        name?: string;
        realm_access?: { roles?: string[] };
      }
    | undefined;
  if (!parsed) return null;

  const roles = new Set((parsed.realm_access?.roles ?? []).map((r) => r.toUpperCase()));
  const rol = roles.has('TECNICO')
    ? 'TECNICO'
    : roles.has('COOPERATIVA')
      ? 'COOPERATIVA'
      : 'AGRICULTOR';

  return {
    id: parsed.sub || '',
    email: parsed.email || parsed.preferred_username || '',
    nombre: parsed.name || null,
    rol,
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const keycloakMode = isKeycloakEnabled();
  const authMode: AuthMode = keycloakMode ? 'keycloak' : 'local';

  const [user, setUser] = useState<UserProfile | null>(() => {
    if (keycloakMode) return null;
    try {
      const saved = localStorage.getItem('dacs_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [token, setToken] = useState<string | null>(() => {
    if (keycloakMode) return null;
    return localStorage.getItem('dacs_token') || localStorage.getItem('token');
  });
  const [isLoading, setIsLoading] = useState<boolean>(keycloakMode);

  useEffect(() => {
    if (!keycloakMode) return;

    let cancelled = false;
    const kc = getKeycloakInstance();
    if (!kc) return;

    const syncSessionFromKeycloak = async (accessToken: string) => {
      localStorage.setItem('dacs_token', accessToken);
      localStorage.setItem('token', accessToken);
      if (!cancelled) {
        setToken(accessToken);
      }

      try {
        const res = await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api/auth/me`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (res.ok) {
          const data = (await res.json()) as { user?: UserProfile };
          if (data.user && !cancelled) {
            localStorage.setItem('dacs_user', JSON.stringify(data.user));
            setUser(data.user);
            return;
          }
        }
      } catch {
        // Si el BFF no responde temporalmente, usamos el perfil del ID/Access token.
      }

      const fallback = buildFallbackProfileFromKeycloak();
      if (fallback && !cancelled) {
        localStorage.setItem('dacs_user', JSON.stringify(fallback));
        setUser(fallback);
      }
    };

    kc.onTokenExpired = () => {
      void kc
        .updateToken(30)
        .then((refreshed) => {
          if (refreshed && kc.token && !cancelled) {
            localStorage.setItem('dacs_token', kc.token);
            localStorage.setItem('token', kc.token);
            setToken(kc.token);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setUser(null);
            setToken(null);
            localStorage.removeItem('dacs_user');
            localStorage.removeItem('dacs_token');
            localStorage.removeItem('token');
          }
        });
    };

    void initKeycloakOnce()
      .then(async (authenticated) => {
        if (cancelled) return;
        if (authenticated && kc.token) {
          await syncSessionFromKeycloak(kc.token);
        } else {
          localStorage.removeItem('dacs_user');
          localStorage.removeItem('dacs_token');
          localStorage.removeItem('token');
          setUser(null);
          setToken(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUser(null);
          setToken(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [keycloakMode]);

  const login = useCallback(async ({ email, password }: LoginCredentials): Promise<void> => {
    setIsLoading(true);
    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.message || 'Credenciales inválidas');
      }

      const data = await res.json();
      const authToken: string = data.token;
      const authUser: UserProfile = data.user;

      localStorage.setItem('dacs_token', authToken);
      localStorage.setItem('token', authToken);
      localStorage.setItem('dacs_user', JSON.stringify(authUser));

      setToken(authToken);
      setUser(authUser);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const register = useCallback(
    async (registerData: RegisterData): Promise<void> => {
      setIsLoading(true);
      try {
        const res = await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(registerData),
        });

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({}));
          throw new Error(errorData.message || 'Error al registrar el usuario');
        }

        // Si el registro fue exitoso, iniciamos sesión automáticamente
        await login({ email: registerData.email, password: registerData.password });
      } finally {
        setIsLoading(false);
      }
    },
    [login],
  );

  const loginWithKeycloak = useCallback(async (redirectPath = '/panel'): Promise<void> => {
    const kc = getKeycloakInstance();
    if (!kc) {
      throw new Error('Keycloak no está configurado en este entorno.');
    }
    const redirectUri = `${window.location.origin}${redirectPath.startsWith('/') ? redirectPath : `/${redirectPath}`}`;
    await kc.login({ redirectUri });
  }, []);

  const registerWithKeycloak = useCallback(async (redirectPath = '/panel'): Promise<void> => {
    const kc = getKeycloakInstance();
    if (!kc) {
      throw new Error('Keycloak no está configurado en este entorno.');
    }
    const redirectUri = `${window.location.origin}${redirectPath.startsWith('/') ? redirectPath : `/${redirectPath}`}`;
    await kc.register({ redirectUri });
  }, []);

  const logout = useCallback(() => {
    setUser(null);
    setToken(null);
    localStorage.removeItem('dacs_user');
    localStorage.removeItem('dacs_token');
    localStorage.removeItem('token');

    if (keycloakMode) {
      const kc = getKeycloakInstance();
      if (kc?.authenticated) {
        void kc.logout({ redirectUri: window.location.origin });
      }
    }
  }, [keycloakMode]);

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      token,
      authMode,
      isAuthenticated: Boolean(user && token),
      isLoading,
      login,
      logout,
      register,
      loginWithKeycloak,
      registerWithKeycloak,
    }),
    [
      user,
      token,
      authMode,
      isLoading,
      login,
      logout,
      register,
      loginWithKeycloak,
      registerWithKeycloak,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
