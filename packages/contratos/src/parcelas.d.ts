/**
 * Contract of the internal parcelas service (services/parcelas): owner of `Usuario`, `Parcela`,
 * `CampaniaCultivo` and `AsociacionProductor`.
 *
 * The service has no authentication: the BFF validates the user token and sends the `userId` /
 * `rol` it extracted from it; the agro service uses the `/internos` endpoints. Dates travel as ISO
 * strings (JSON).
 */
import type { RegistroCampaniaInternal } from './agro.js';
import type { ParcelaSimulacionDto, RindeHistoricoDto } from './simulacion.js';

export type RolUsuarioInterno = 'AGRICULTOR' | 'COOPERATIVA' | 'TECNICO';

/** A parcela row as stored (the GeoJSON polygon is opaque for the consumers). */
export interface ParcelaInterna {
  id: string;
  userId: string;
  nombre: string | null;
  poligono: unknown;
  hectareas: number;
  createdAt: string;
  updatedAt: string;
}

/** User fields that may leave the service. The password hash never does. */
export interface UsuarioInterno {
  id: string;
  email: string;
  nombre: string | null;
  rol: RolUsuarioInterno;
  createdAt: string;
}

/** Identity the BFF signs into its token / puts in `request.user`. */
export interface UsuarioSesionInterno {
  id: string;
  email: string;
  nombre: string | null;
  rol: RolUsuarioInterno;
}

/** POST /usuarios -> 201 `CrearUsuarioResponse`, 409 when the email is taken. */
export interface CrearUsuarioInternalRequest {
  email: string;
  password: string;
  nombre?: string;
  rol?: 'AGRICULTOR' | 'COOPERATIVA';
}

export interface CrearUsuarioResponse {
  user: UsuarioInterno;
}

/** POST /usuarios/verificar-credenciales -> 200 `UsuarioSesionResponse`, 401 on bad credentials. */
export interface VerificarCredencialesInternalRequest {
  email: string;
  password: string;
}

export interface UsuarioSesionResponse {
  user: UsuarioSesionInterno;
}

/** GET /usuarios/:id and GET /usuarios/por-email -> 200 or 404. */
export interface UsuarioResponse {
  user: UsuarioInterno;
}

/**
 * POST /usuarios/sincronizar-keycloak -> 200 `UsuarioSesionResponse`, 403 when the existing local
 * account cannot be linked (email not verified). The BFF already verified the token.
 */
export interface SincronizarUsuarioKeycloakInternalRequest {
  email: string;
  nombre: string | null;
  rol: RolUsuarioInterno;
  emailVerified: boolean;
}

/** GET /parcelas/:id/propia?userId= (owner only). */
export type ParcelaPropiaResponse = ParcelaSimulacionDto;

/** GET /parcelas/:id/contexto-rotacion?userId=&rol= (owner or associated técnico). */
export interface ContextoRotacionResponse {
  parcela: { id: string; nombre: string | null };
  registros: RegistroCampaniaInternal[];
}

/** GET /parcelas/:id/contexto-recomendacion?userId= (owner only). */
export interface ContextoRecomendacionResponse {
  parcela: { id: string; nombre: string | null };
  historial: Array<{ cultivo: string; campania: string }>;
}

/** GET /parcelas/:id/contexto-simulacion?userId= (owner only). */
export interface ContextoSimulacionResponse {
  parcela: ParcelaSimulacionDto;
  rindesHistoricos: RindeHistoricoDto[];
}

/** GET /parcelas/:id/datos-informe?userId=&rol= (owner or associated técnico). */
export interface DatosParcelaInformeResponse {
  parcela: ParcelaInterna;
  usuario: { id: string; nombre: string | null; email: string; rol: RolUsuarioInterno };
  campanias: RegistroCampaniaInternal[];
}

/** Entry of `GET /asociaciones/productor/:productorId/tecnicos`. */
export interface TecnicoAsociadoInterno {
  asociacionId: string;
  fechaAsociacion: string;
  tecnico: { id: string; nombre: string | null; email: string; rol: RolUsuarioInterno };
}

/** Entry of `GET /asociaciones/tecnico/:tecnicoId/productores`. */
export interface ProductorAsociadoInterno {
  asociacionId: string;
  fechaAsociacion: string;
  productor: {
    id: string;
    nombre: string | null;
    email: string;
    rol: RolUsuarioInterno;
    parcelas: Array<{ id: string; nombre: string | null; hectareas: number; createdAt: string }>;
  };
}

/** POST /asociaciones: the productor grants a técnico (found by email) access. */
export interface VincularTecnicoInternalRequest {
  productorId: string;
  email: string;
}

/** GET /internos/parcelas/:id: parcela plus its owner, for the agro alertas worker and clima. */
export interface ParcelaConUsuarioInterna {
  parcela: { id: string; userId: string; nombre: string | null; hectareas: number; poligono: unknown };
  usuario: { id: string; email: string; nombre: string | null };
}

/** GET /internos/parcelas?userId=&parcelaId= (both optional: no filter lists every parcela). */
export interface ListaParcelaIdsResponse {
  parcelas: Array<{ id: string }>;
}

/** POST /internos/parcelas/lote */
export interface ParcelasLoteInternalRequest {
  ids: string[];
}

export interface ParcelasLoteResponse {
  parcelas: ParcelaSimulacionDto[];
}
