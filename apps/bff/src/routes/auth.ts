import type { FastifyPluginAsync } from 'fastify';
import {
  ParcelasServiceError,
  crearUsuario,
  obtenerUsuario,
  responderErrorParcelas,
  verificarCredenciales,
} from '../clients/parcelas.js';
import { getKeycloakConfig } from '../services/keycloak.js';
import { isLocalJwtEnabled } from '../plugins/auth.js';

interface RegisterBody {
  email: string;
  password: string;
  nombre?: string;
  rol?: 'AGRICULTOR' | 'COOPERATIVA';
}

interface LoginBody {
  email: string;
  password: string;
}

export const authRoutes: FastifyPluginAsync = async (app) => {
  // With Keycloak active, local credentials would only mint tokens that authenticate() rejects,
  // and local sign-ups could squat emails of future Keycloak users: disable both endpoints.
  const rejectWhenKeycloakOnly = async (
    _request: unknown,
    reply: { code: (n: number) => { send: (b: unknown) => unknown } },
  ) => {
    if (getKeycloakConfig() && !isLocalJwtEnabled()) {
      return reply.code(403).send({
        error: 'Forbidden',
        message: 'La autenticación local está deshabilitada: iniciá sesión con Keycloak.',
      });
    }
  };

  // Configuración pública de autenticación (permite inspeccionar si corre OIDC con Keycloak)
  app.get(
    '/config',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Obtener proveedor de autenticación activo (Keycloak OIDC o local)',
      },
    },
    async (_request, reply) => {
      const kc = getKeycloakConfig();
      if (kc) {
        return reply.code(200).send({
          provider: 'keycloak',
          keycloak: {
            url: kc.url,
            realm: kc.realm,
            clientId: kc.clientId,
          },
        });
      }
      return reply.code(200).send({ provider: 'local' });
    },
  );

  // US-02: Registro de usuario
  app.post<{ Body: RegisterBody }>(
    '/register',
    {
      preHandler: rejectWhenKeycloakOnly,
      schema: {
        tags: ['Auth'],
        summary: 'Registro de nuevo usuario (US-02)',
        description: 'Crea un usuario con correo, contraseña (mínimo 8 caracteres) y rol opcional.',
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 8 },
            nombre: { type: 'string' },
            rol: {
              type: 'string',
              enum: ['AGRICULTOR', 'COOPERATIVA'],
              default: 'AGRICULTOR',
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { email, password, nombre, rol = 'AGRICULTOR' } = request.body;

      // El servicio parcelas normaliza el email, valida duplicados (409), guarda el hash bcrypt y
      // nunca asigna rol TECNICO (bloqueante seguridad US-11).
      try {
        const { body } = await crearUsuario({ email, password, nombre, rol });
        return reply.code(201).send({
          message: 'Usuario registrado exitosamente',
          user: body.user,
        });
      } catch (error) {
        if (error instanceof ParcelasServiceError && error.status === 409) {
          return reply.code(409).send(error.body);
        }
        const respondido = responderErrorParcelas(reply, error);
        if (respondido) return respondido;
        throw error;
      }
    }
  );

  // US-03: Inicio de sesión
  app.post<{ Body: LoginBody }>(
    '/login',
    {
      preHandler: rejectWhenKeycloakOnly,
      schema: {
        tags: ['Auth'],
        summary: 'Inicio de sesión con credenciales (US-03)',
        description: 'Autentica al usuario y devuelve el token JWT firmado.',
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email' },
            password: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;

      // El servicio parcelas verifica las credenciales (bcrypt); el BFF firma el token (JWT_SECRET).
      let user;
      try {
        ({ body: { user } } = await verificarCredenciales({ email, password }));
      } catch (error) {
        // Criterio 2: si falla, 401 sin indicar cuál de los datos falló
        if (error instanceof ParcelasServiceError && error.status === 401) {
          return reply.code(401).send(error.body);
        }
        const respondido = responderErrorParcelas(reply, error);
        if (respondido) return respondido;
        throw error;
      }

      // Criterio 1: Token JWT con expiración
      const token = app.jwt.sign({
        id: user.id,
        email: user.email,
        rol: user.rol,
      });

      return reply.code(200).send({
        token,
        user: {
          id: user.id,
          email: user.email,
          nombre: user.nombre,
          rol: user.rol,
        },
      });
    }
  );

  // Verificación de sesión / usuario actual (Ruta protegida)
  app.get(
    '/me',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Obtener perfil del usuario autenticado',
        security: [{ bearerAuth: [] }],
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      try {
        const user = await obtenerUsuario(request.user.id);

        if (!user) {
          return reply.code(404).send({
            error: 'Not Found',
            message: 'Usuario no encontrado',
          });
        }

        return reply.code(200).send({ user });
      } catch (error) {
        const respondido = responderErrorParcelas(reply, error);
        if (respondido) return respondido;
        throw error;
      }
    }
  );
};
