// Tipos de cuenta (RN-09): una cuenta es de cliente o de negocio, nunca de los dos.
export type TipoCuenta = 'cliente' | 'negocio';

// Lo que el guard deja en la petición después de validar el token de Firebase.
export interface UsuarioAutenticado {
  uid: string;
  correo?: string;
  // Custom claim que se pone al registrar la cuenta (MVP-01 y MVP-02).
  // Puede faltar en cuentas creadas a mano en la consola de Firebase.
  tipo?: TipoCuenta;
  // Datos del ID token que usa el alta de cuentas de Google.
  nombre?: string;
  proveedor?: string;
  correoVerificado?: boolean;
}
