import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  ValidateIf,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import { horaAMinutos } from '../horario-tiempo.util.js';
import { IntervaloHorarioDto } from './respuesta-negocio-publico.dto.js';

function esHorarioDiaValido(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const objeto = value as Record<string, unknown>;
  const claves = Object.keys(objeto);
  if (
    claves.length !== 2 ||
    !claves.includes('abre') ||
    !claves.includes('cierra')
  ) {
    return false;
  }

  const abre = horaAMinutos(objeto.abre);
  const cierra = horaAMinutos(objeto.cierra);
  return abre !== null && cierra !== null && cierra > abre;
}

/**
 * Valida que el valor de un día sea null (descanso) o un objeto con `abre` y
 * `cierra` en HH:mm y cierre posterior a la apertura. El error queda asociado
 * al día, para que la respuesta 400 indique qué día falló.
 */
function EsHorarioDiaValido(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'esHorarioDiaValido',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown): boolean => esHorarioDiaValido(value),
      },
    });
  };
}

function mensajeHorarioDia(dia: string) {
  return (args: ValidationArguments): string => {
    const value = args.value;
    if (value === undefined) {
      return `El día ${dia} es obligatorio (use null si es de descanso).`;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return `El horario del ${dia} debe ser null o un objeto { abre, cierra }.`;
    }

    const objeto = value as Record<string, unknown>;
    const claves = Object.keys(objeto);
    if (
      claves.length !== 2 ||
      !claves.includes('abre') ||
      !claves.includes('cierra')
    ) {
      return `El horario del ${dia} debe tener exactamente las propiedades abre y cierra.`;
    }

    const abre = horaAMinutos(objeto.abre);
    const cierra = horaAMinutos(objeto.cierra);
    if (abre === null || cierra === null) {
      return `El horario del ${dia} debe usar horas en formato HH:mm (00:00 a 23:59).`;
    }
    if (cierra <= abre) {
      return `La hora de cierre del ${dia} debe ser posterior a la hora de apertura.`;
    }
    return `El horario del ${dia} no es válido.`;
  };
}

export class ActualizarHorarioDto {
  @ApiProperty({
    description:
      'Horario del lunes en formato { abre, cierra } (HH:mm) o null si es día de descanso',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNotEmpty({ message: mensajeHorarioDia('lunes') })
  @EsHorarioDiaValido({ message: mensajeHorarioDia('lunes') })
  lunes!: IntervaloHorarioDto | null;

  @ApiProperty({
    description:
      'Horario del martes en formato { abre, cierra } (HH:mm) o null si es día de descanso',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNotEmpty({ message: mensajeHorarioDia('martes') })
  @EsHorarioDiaValido({ message: mensajeHorarioDia('martes') })
  martes!: IntervaloHorarioDto | null;

  @ApiProperty({
    description:
      'Horario del miércoles en formato { abre, cierra } (HH:mm) o null si es día de descanso',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNotEmpty({ message: mensajeHorarioDia('miercoles') })
  @EsHorarioDiaValido({ message: mensajeHorarioDia('miercoles') })
  miercoles!: IntervaloHorarioDto | null;

  @ApiProperty({
    description:
      'Horario del jueves en formato { abre, cierra } (HH:mm) o null si es día de descanso',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNotEmpty({ message: mensajeHorarioDia('jueves') })
  @EsHorarioDiaValido({ message: mensajeHorarioDia('jueves') })
  jueves!: IntervaloHorarioDto | null;

  @ApiProperty({
    description:
      'Horario del viernes en formato { abre, cierra } (HH:mm) o null si es día de descanso',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNotEmpty({ message: mensajeHorarioDia('viernes') })
  @EsHorarioDiaValido({ message: mensajeHorarioDia('viernes') })
  viernes!: IntervaloHorarioDto | null;

  @ApiProperty({
    description:
      'Horario del sábado en formato { abre, cierra } (HH:mm) o null si es día de descanso',
    type: IntervaloHorarioDto,
    nullable: true,
    example: null,
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNotEmpty({ message: mensajeHorarioDia('sabado') })
  @EsHorarioDiaValido({ message: mensajeHorarioDia('sabado') })
  sabado!: IntervaloHorarioDto | null;

  @ApiProperty({
    description:
      'Horario del domingo en formato { abre, cierra } (HH:mm) o null si es día de descanso',
    type: IntervaloHorarioDto,
    nullable: true,
    example: null,
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNotEmpty({ message: mensajeHorarioDia('domingo') })
  @EsHorarioDiaValido({ message: mensajeHorarioDia('domingo') })
  domingo!: IntervaloHorarioDto | null;
}
