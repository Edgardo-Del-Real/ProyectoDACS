import type { FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import type {
  CrearUsuarioInternalRequest,
  SincronizarUsuarioKeycloakInternalRequest,
  VerificarCredencialesInternalRequest,
} from '@proyectodacs/contratos';
import { prisma } from '../db.js';
import { KeycloakAccountLinkError, sincronizarUsuarioKeycloak } from '../services/keycloak-sync.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' }, message: { type: 'string' } },
};

const USUARIO_PUBLICO_SELECT = {
  id: true,
  email: true,
  nombre: true,
  rol: true,
  createdAt: true,
} as const;

const ROLES = ['AGRICULTOR', 'COOPERATIVA', 'TECNICO'] as const;

/**
 * Users: creation, credential check (bcrypt), lookups and the Keycloak JIT sync. The password hash
 * is read only to verify a password and never leaves the service. The BFF signs the session token.
 */
export const usuariosRoutes: FastifyPluginAsync = async (app) => {
  // POST /usuarios - Registro (US-02)
  app.post<{ Body: CrearUsuarioInternalRequest }>(
    '/',
    {
      schema: {
        tags: ['Usuarios'],
        summary: 'Crear un usuario con contraseña bcrypt (US-02)',
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', minLength: 1 },
            password: { type: 'string', minLength: 8 },
            nombre: { type: 'string' },
            rol: { type: 'string', enum: ['AGRICULTOR', 'COOPERATIVA'] },
          },
        },
        response: { 409: errorSchema },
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

      // Bloqueante seguridad US-11: el registro público nunca permite autoasignarse rol TECNICO.
      // Las cuentas técnicas son habilitadas administrativamente o sembradas en el seed.
      const rolFinal = rol === 'COOPERATIVA' ? 'COOPERATIVA' : 'AGRICULTOR';

      const user = await prisma.usuario.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          nombre: nombre?.trim() || null,
          rol: rolFinal,
        },
        select: USUARIO_PUBLICO_SELECT,
      });

      return reply.code(201).send({ user });
    },
  );

  // POST /usuarios/verificar-credenciales - Login (US-03): el BFF firma el token si responde 200
  app.post<{ Body: VerificarCredencialesInternalRequest }>(
    '/verificar-credenciales',
    {
      schema: {
        tags: ['Usuarios'],
        summary: 'Verificar email y contraseña (bcrypt) y devolver la identidad del usuario (US-03)',
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', minLength: 1 },
            password: { type: 'string' },
          },
        },
        response: { 401: errorSchema },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;
      const normalizedEmail = email.toLowerCase().trim();

      const user = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
      });

      // Criterio 2: si falla, responder 401 sin indicar cuál de los datos falló
      const credencialesValidas = user ? await bcrypt.compare(password, user.passwordHash) : false;
      if (!user || !credencialesValidas) {
        return reply.code(401).send({
          error: 'Unauthorized',
          message: 'Credenciales inválidas',
        });
      }

      return {
        user: {
          id: user.id,
          email: user.email,
          nombre: user.nombre,
          rol: user.rol,
        },
      };
    },
  );

  // POST /usuarios/sincronizar-keycloak - Alta / actualización JIT de un usuario de Keycloak
  app.post<{ Body: SincronizarUsuarioKeycloakInternalRequest }>(
    '/sincronizar-keycloak',
    {
      schema: {
        tags: ['Usuarios'],
        summary: 'Sincronización Just-In-Time de un usuario autenticado por Keycloak',
        body: {
          type: 'object',
          required: ['email', 'rol', 'emailVerified'],
          properties: {
            email: { type: 'string', minLength: 1 },
            nombre: { type: 'string', nullable: true },
            rol: { type: 'string', enum: [...ROLES] },
            emailVerified: { type: 'boolean' },
          },
        },
        response: { 403: errorSchema },
      },
    },
    async (request, reply) => {
      const { email, nombre, rol, emailVerified } = request.body;
      try {
        const user = await sincronizarUsuarioKeycloak({
          email: email.toLowerCase().trim(),
          nombre: nombre ?? null,
          rol,
          emailVerified,
        });
        return { user: { id: user.id, email: user.email, nombre: user.nombre ?? null, rol: user.rol } };
      } catch (err) {
        if (err instanceof KeycloakAccountLinkError) {
          return reply.code(403).send({ error: 'Forbidden', message: err.message });
        }
        throw err;
      }
    },
  );

  // GET /usuarios/por-email?email= - Búsqueda por correo
  app.get<{ Querystring: { email: string } }>(
    '/por-email',
    {
      schema: {
        tags: ['Usuarios'],
        summary: 'Buscar un usuario por correo electrónico',
        querystring: {
          type: 'object',
          required: ['email'],
          properties: { email: { type: 'string', minLength: 1 } },
        },
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const user = await prisma.usuario.findUnique({
        where: { email: request.query.email.toLowerCase().trim() },
        select: USUARIO_PUBLICO_SELECT,
      });
      if (!user) return reply.code(404).send({ error: 'Usuario no encontrado' });
      return { user };
    },
  );

  // GET /usuarios/:id - Búsqueda por id
  app.get<{ Params: { id: string } }>(
    '/:id',
    {
      schema: {
        tags: ['Usuarios'],
        summary: 'Obtener un usuario por id',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const user = await prisma.usuario.findUnique({
        where: { id: request.params.id },
        select: USUARIO_PUBLICO_SELECT,
      });
      if (!user) return reply.code(404).send({ error: 'Usuario no encontrado' });
      return { user };
    },
  );
};
