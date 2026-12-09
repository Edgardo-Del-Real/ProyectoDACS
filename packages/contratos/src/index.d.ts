/**
 * Shared contracts between the BFF and the internal services.
 *
 * Types only: this package ships declaration files and no runtime code, so consumers must use
 * `import type`. Keeping it runtime-free avoids a build step and version skew between services.
 */
export * from './mercado.js';
export * from './simulacion.js';
export * from './tipo-cambio.js';
export * from './agro.js';
export * from './parcelas.js';
