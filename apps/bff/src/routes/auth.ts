import type { FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { prisma } from '../db.js';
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

      const normalizedEmail = email.toLowerCase().trim();

      // Criterio 2: Validar si el email ya existe
      const existingUser = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
      });

      if (existingUser) {
        return reply.code(409).send({
          error: 'Conflict',
          message: 'El correo electrónico ya está registrado',
        });
      }

      // Criterio 4: Guardar contraseña con hash bcrypt
      const passwordHash = await bcrypt.hash(password, 10);

      // Bloqueante seguridad US-11: El registro público nunca permite autoasignarse rol TECNICO.
      // Las cuentas técnicas son habilitadas administrativamente o sembradas en el seed.
      const rolFinal = rol === 'COOPERATIVA' ? 'COOPERATIVA' : 'AGRICULTOR';

      const user = await prisma.usuario.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          nombre: nombre?.trim() || null,
          rol: rolFinal,
        },
        select: {
          id: true,
          email: true,
          nombre: true,
          rol: true,
          createdAt: true,
        },
      });

      return reply.code(201).send({
        message: 'Usuario registrado exitosamente',
        user,
      });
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
      const normalizedEmail = email.toLowerCase().trim();

      const user = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
      });

      // Criterio 2: Si falla, responder 401 sin indicar cuál de los datos falló
      if (!user) {
        return reply.code(401).send({
          error: 'Unauthorized',
          message: 'Credenciales inválidas',
        });
      }

      const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
      if (!isPasswordValid) {
        return reply.code(401).send({
          error: 'Unauthorized',
          message: 'Credenciales inválidas',
        });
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
      const user = await prisma.usuario.findUnique({
        where: { id: request.user.id },
        select: {
          id: true,
          email: true,
          nombre: true,
          rol: true,
          createdAt: true,
        },
      });

      if (!user) {
        return reply.code(404).send({
          error: 'Not Found',
          message: 'Usuario no encontrado',
        });
      }

      return reply.code(200).send({ user });
    }
  );
};
