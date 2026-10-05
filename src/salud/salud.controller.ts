import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Publico } from '../comun/auth/decoradores.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';

export interface EstadoSalud {
  estado: 'ok';
  firebase: boolean;
  hora: string;
}

@ApiTags('salud')
@Controller('salud')
export class SaludController {
  constructor(private readonly firebase: FirebaseService) {}

  @Publico()
  @Get()
  @ApiOkResponse({
    description:
      'La API está arriba. `firebase` indica si las credenciales están configuradas.',
  })
  revisar(): EstadoSalud {
    return {
      estado: 'ok',
      firebase: this.firebase.configurado,
      hora: new Date().toISOString(),
    };
  }
}
