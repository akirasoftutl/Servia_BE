import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { FieldPath, Timestamp, type Query } from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  estadoEfectivo,
  servicioDe,
} from '../reservas/estado-efectivo.util.js';
import { fechaAUtc } from '../reservas/fechas-reserva.util.js';
import {
  ListarClientesNegocioDto,
  ListarHistorialClienteDto,
} from './dto/listar-clientes-negocio.dto.js';
import type {
  ClienteNegocioDto,
  RespuestaClientesNegocioDto,
  RespuestaHistorialClienteDto,
  ReservaHistorialClienteDto,
} from './dto/respuesta-clientes-negocio.dto.js';

const TOPE = 5000;
const NO_EXISTE = 'El cliente no existe en tu negocio.';
const normalizar = (texto: string) =>
  texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const idValido = (id: unknown): id is string =>
  typeof id === 'string' &&
  Buffer.byteLength(id) <= 1500 &&
  /^(?!\.\.?$)(?!__.*__$)[^/]+$/.test(id);
const codificar = (valor: object) =>
  `v1.${Buffer.from(JSON.stringify(valor)).toString('base64url')}`;
const compararId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
interface Posicion {
  negocioId: string;
  clienteUid: string;
  ultimaReserva?: string;
  inicio?: string;
  id?: string;
}

@Injectable()
export class ClientesNegocioService {
  constructor(private readonly firebase: FirebaseService) {}

  async listar(
    usuario: UsuarioAutenticado | undefined,
    filtro: ListarClientesNegocioDto = new ListarClientesNegocioDto(),
  ): Promise<RespuestaClientesNegocioDto> {
    const negocioId = this.negocioId(usuario);
    const cursor = this.cursor(filtro.cursor, negocioId, 'ultimaReserva');
    const consulta = this.reservas(negocioId);
    let clientes = await this.agrupar(consulta);
    if (filtro.q !== undefined)
      clientes = clientes.filter((c) =>
        normalizar(c.nombre).includes(normalizar(filtro.q!)),
      );
    clientes.sort(
      (a, b) =>
        b.ultimaReserva.localeCompare(a.ultimaReserva) ||
        compararId(a.clienteUid, b.clienteUid),
    );
    if (cursor)
      clientes = clientes.filter(
        (c) =>
          c.ultimaReserva < cursor.ultimaReserva! ||
          (c.ultimaReserva === cursor.ultimaReserva &&
            compararId(c.clienteUid, cursor.clienteUid) > 0),
      );
    const items = clientes.slice(0, filtro.limite);
    const ultimo = items.at(-1);
    return {
      items,
      siguiente:
        clientes.length > filtro.limite && ultimo
          ? codificar({
              negocioId,
              ultimaReserva: ultimo.ultimaReserva,
              clienteUid: ultimo.clienteUid,
            })
          : null,
    };
  }

  async historial(
    usuario: UsuarioAutenticado | undefined,
    clienteUid: string,
    filtro: ListarHistorialClienteDto = new ListarHistorialClienteDto(),
  ): Promise<RespuestaHistorialClienteDto> {
    const negocioId = this.negocioId(usuario);
    if (!idValido(clienteUid)) throw new NotFoundException(NO_EXISTE);
    const propias = this.reservas(negocioId).where(
      'clienteUid',
      '==',
      clienteUid,
    );
    // RN-46: comprobar la relación antes de leer usuarios o aplicar el estado.
    if ((await propias.limit(1).get()).empty)
      throw new NotFoundException(NO_EXISTE);
    const cursor = this.cursor(filtro.cursor, negocioId, 'inicio', clienteUid);
    const [cliente] = await this.agrupar(propias);
    const ahora = new Date();
    let consulta = propias;
    if (filtro.estado)
      consulta =
        filtro.estado === 'rechazada_vencimiento'
          ? consulta.where('estado', 'in', [
              'pendiente',
              'rechazada_vencimiento',
            ])
          : consulta.where('estado', '==', filtro.estado);
    consulta = consulta
      .orderBy('inicio', 'desc')
      .orderBy(FieldPath.documentId(), 'desc');
    if (cursor)
      consulta = consulta.startAfter(
        Timestamp.fromDate(new Date(cursor.inicio!)),
        cursor.id!,
      );
    const items: ReservaHistorialClienteDto[] = [];
    // El filtro efectivo puede descartar Pendientes vencidas; continuar hasta llenar la página.
    while (items.length <= filtro.limite) {
      const faltan = filtro.limite + 1 - items.length;
      const pagina = await consulta.limit(faltan).get();
      for (const doc of pagina.docs) {
        const d = doc.data();
        const estado = estadoEfectivo(d, ahora);
        if (filtro.estado && estado !== filtro.estado) continue;
        items.push({
          id: doc.id,
          folio: typeof d.folio === 'string' ? d.folio : '',
          servicioNombre: servicioDe(d.servicio).nombre,
          inicio: fechaAUtc(d.inicio)?.toISOString() ?? '',
          fin: fechaAUtc(d.fin)?.toISOString() ?? '',
          estado,
          motivo: typeof d.motivo === 'string' ? d.motivo : null,
        });
      }
      if (items.length > filtro.limite || pagina.size < faltan || pagina.empty)
        break;
      consulta = consulta.startAfter(pagina.docs[pagina.docs.length - 1]);
    }
    const hayMas = items.length > filtro.limite;
    items.splice(filtro.limite);
    const ultimo = items.at(-1);
    return {
      cliente,
      items,
      siguiente:
        hayMas && ultimo
          ? codificar({
              negocioId,
              clienteUid,
              inicio: ultimo.inicio,
              id: ultimo.id,
            })
          : null,
    };
  }

  private negocioId(usuario: UsuarioAutenticado | undefined): string {
    if (!usuario?.uid)
      throw new UnauthorizedException('Falta el token de sesión.');
    return usuario.uid;
  }
  private reservas(negocioId: string): Query {
    return this.firebase
      .firestore()
      .collection('reservas')
      .where('negocioId', '==', negocioId);
  }
  private async agrupar(consulta: Query): Promise<ClienteNegocioDto[]> {
    const snapshot = await consulta
      .select('clienteUid', 'estado', 'inicio')
      .limit(TOPE)
      .get();
    // No leer un documento 5001: un conteo agregado detecta el exceso al llegar al tope.
    if (
      snapshot.size === TOPE &&
      (await consulta.count().get()).data().count > TOPE
    )
      throw new BadRequestException(
        'Tu negocio tiene demasiadas reservas para listar clientes. Acorta la búsqueda.',
      );
    const grupos = new Map<string, ClienteNegocioDto>();
    for (const doc of snapshot.docs) {
      const d = doc.data();
      if (!idValido(d.clienteUid)) continue;
      const inicio = fechaAUtc(d.inicio)?.toISOString() ?? '';
      const c = grupos.get(d.clienteUid) ?? {
        clienteUid: d.clienteUid,
        nombre: '',
        telefono: null,
        correo: null,
        totalReservas: 0,
        completadas: 0,
        canceladas: 0,
        ultimaReserva: '',
      };
      c.totalReservas++;
      if (d.estado === 'cancelada') c.canceladas++;
      if (d.estado === 'completada') c.completadas++; // RN-51: nunca inferir desde Confirmada.
      if (inicio > c.ultimaReserva) c.ultimaReserva = inicio;
      grupos.set(c.clienteUid, c);
    }
    const clientes = [...grupos.values()];
    const db = this.firebase.firestore();
    // Lotes acotados y máscara de contacto: no cargar campos ajenos al contrato.
    for (let i = 0; i < clientes.length; i += 100) {
      const lote = clientes.slice(i, i + 100);
      const usuarios = await db.getAll(
        ...lote.map((c) => db.collection('usuarios').doc(c.clienteUid)),
        { fieldMask: ['nombre', 'telefono', 'correo'] },
      );
      usuarios.forEach((doc, j) => {
        const d = doc.data() ?? {};
        lote[j].nombre = typeof d.nombre === 'string' ? d.nombre : '';
        lote[j].telefono = typeof d.telefono === 'string' ? d.telefono : null;
        lote[j].correo = typeof d.correo === 'string' ? d.correo : null;
      });
    }
    return clientes;
  }
  private cursor(
    texto: string | undefined,
    negocioId: string,
    fecha: 'inicio' | 'ultimaReserva',
    clienteUid?: string,
  ): Posicion | null {
    if (texto === undefined) return null;
    try {
      if (!/^v1\.[A-Za-z0-9_-]+$/.test(texto) || texto.length > 2000)
        throw new Error();
      const c = JSON.parse(
        Buffer.from(texto.slice(3), 'base64url').toString('utf8'),
      ) as Posicion;
      const valorFecha = c[fecha];
      if (
        c.negocioId !== negocioId ||
        !idValido(c.clienteUid) ||
        typeof valorFecha !== 'string' ||
        !fechaAUtc(valorFecha) ||
        new Date(valorFecha).toISOString() !== valorFecha ||
        (clienteUid !== undefined &&
          (c.clienteUid !== clienteUid || !idValido(c.id)))
      )
        throw new Error();
      return c;
    } catch {
      throw new BadRequestException(
        'El cursor no es válido para este negocio y cliente.',
      );
    }
  }
}
