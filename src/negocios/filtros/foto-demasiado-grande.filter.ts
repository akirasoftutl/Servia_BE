import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { Response } from 'express';
import { MENSAJE_FOTO_GRANDE } from '../fotos-imagen.util.js';

/**
 * Multer rechaza el archivo antes de llegar al controlador cuando supera el
 * límite. Este filtro traduce ese 413 a un mensaje en español.
 */
@Catch(PayloadTooLargeException)
export class FiltroFotoDemasiadoGrande implements ExceptionFilter {
  catch(_excepcion: PayloadTooLargeException, host: ArgumentsHost): void {
    const respuesta = host.switchToHttp().getResponse<Response>();
    respuesta.status(HttpStatus.PAYLOAD_TOO_LARGE).json({
      statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
      message: MENSAJE_FOTO_GRANDE,
    });
  }
}
