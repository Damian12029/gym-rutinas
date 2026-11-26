import type { Alumno, Registro } from './tipos'

// Lo que viaja entre la app y el servidor. Lo usan los dos lados, así el formato vive en un solo lugar.

export type Rol = 'profe' | 'alumno'

/** Quién es este dispositivo para el servidor. */
export interface Yo {
  rol: Rol
  /** Solo para el alumno: de quién son los datos que ve. */
  alumnoId: string | null
  /** Nombre del alumno, o "Profe". */
  nombre: string
}

/**
 * Un alumno (con sus rutinas adentro) o su baja.
 * `v` es la versión del servidor sobre la que se hizo el cambio: si nadie lo tocó desde
 * entonces, el cambio entra directo; si otro dispositivo lo cambió en el medio, se decide por fecha.
 */
export interface FilaAlumno {
  id: string
  v?: number
  actualizado: number
  baja: number | null
  alumno: Alumno | null
}

/**
 * Lo anotado de un ejercicio en una fecha (hay uno solo por ejercicio y fecha). Si se borró,
 * `baja` dice cuándo y `registro` viene vacío pero con la fecha de cada serie borrada: así lo
 * que otro dispositivo anotó después del borrado no se pierde.
 */
export interface FilaRegistro {
  alumnoId: string
  ejercicioId: string
  fecha: string
  actualizado: number
  baja: number | null
  registro: Registro | null
}

/**
 * Va como texto plano y con el token adentro: así el navegador no manda antes la consulta
 * de permisos (CORS) y cada sincronización es un solo viaje.
 */
export interface PedidoSincronizar {
  token: string
  /** Hasta dónde ya bajó este dispositivo (la `hasta` de la respuesta anterior). */
  desde: number
  alumnos: FilaAlumno[]
  registros: FilaRegistro[]
}

export interface RespuestaSincronizar {
  hasta: number
  /** Quedan más cambios por bajar: pedir de nuevo con `desde = hasta`. */
  mas: boolean
  alumnos: FilaAlumno[]
  registros: FilaRegistro[]
  yo: Yo
}

export interface RespuestaVincular {
  token: string
  yo: Yo
}

export interface RespuestaInvitacion {
  codigo: string
  /** Hasta cuándo sirve (ms). null: no vence. */
  vence: number | null
}

/** Al crear el espacio: el primer link del profe y la llave para recuperarlo si pierde todo. */
export interface RespuestaAlta extends RespuestaInvitacion {
  llave: string
}

/** Un teléfono o una PC conectada. */
export interface DispositivoConectado {
  id: number
  rol: Rol
  alumnoId: string | null
  /** Nombre del alumno (si es de un alumno). */
  alumno: string | null
  /** "iPhone · Safari", "Windows · Chrome"... */
  descripcion: string
  conectado: number
  usado: number
  /** Es el dispositivo que pregunta. */
  esEste: boolean
}

/**
 * Por qué el servidor no reconoce al dispositivo. Solo `desconectado` (alguien lo desconectó)
 * borra lo guardado en el dispositivo: si el servidor perdiera sus datos, los teléfonos son la copia.
 */
export type MotivoRechazo = 'desconectado' | 'desconocido' | 'vencido'

// ---------- Códigos para entrar ----------

export const LARGO_CODIGO = 10
export const LARGO_LLAVE = 24
// 32 caracteres sin I, O, 0 ni 1, que se confunden al leerlos en voz alta o copiarlos a mano.
const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function alAzar(largo: number): string {
  const azar = crypto.getRandomValues(new Uint8Array(largo))
  // 256 es múltiplo de 32: tomar 5 bits no favorece ninguna letra.
  return Array.from(azar, (b) => ALFABETO_CODIGO[b & 31]).join('')
}

export function codigoAlAzar(): string {
  return alAzar(LARGO_CODIGO)
}

/** 24 caracteres (120 bits): imposible de adivinar aunque se pruebe sin parar. */
export function llaveAlAzar(): string {
  return alAzar(LARGO_LLAVE)
}

/** "ABCD-EFGH-JKLM-NPQR-STUV-WXYZ": para anotarla sin errores. */
export function formatearLlave(llave: string): string {
  return (normalizarCodigo(llave).match(/.{1,4}/g) ?? []).join('-')
}

export function normalizarCodigo(texto: string): string {
  return texto.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** "ABCDE-FGHIJ": más fácil de dictar y de copiar. */
export function formatearCodigo(codigo: string): string {
  const c = normalizarCodigo(codigo)
  return c.length > 5 ? `${c.slice(0, 5)}-${c.slice(5)}` : c
}

// ---------- Lo anotado en dos dispositivos ----------

/** Cuándo se tocó la serie `i`. Lo anotado antes de que existiera el dato cuenta desde `actualizado`. */
export function cuandoSerie(r: Registro, i: number): number {
  const c = r.cuandoPesos?.[i]
  if (c !== undefined) return c
  return (r.pesos[i] ?? null) !== null ? r.actualizado : 0
}

export function cuandoNotaDe(r: Registro): number {
  return r.cuandoNota ?? (r.nota.trim() ? r.actualizado : 0)
}

export function estaVacio(r: Pick<Registro, 'pesos' | 'nota'>): boolean {
  return r.pesos.every((p) => p == null) && !r.nota.trim()
}

/**
 * Las fechas de cada serie después de un cambio: las series que cambiaron llevan `ahora`; las
 * demás conservan la suya (una serie nueva que quedó vacía, "nunca").
 */
export function sellarCambios(previo: Registro | undefined, pesos: (number | null)[], nota: string, ahora: number): Pick<Registro, 'cuandoPesos' | 'cuandoNota'> {
  const largo = Math.max(pesos.length, previo?.pesos.length ?? 0, previo?.cuandoPesos?.length ?? 0)
  const cuandoPesos = Array.from({ length: largo }, (_, i) => {
    if ((previo?.pesos[i] ?? null) !== (pesos[i] ?? null)) return ahora
    return previo ? cuandoSerie(previo, i) : 0
  })
  while (cuandoPesos.length && cuandoPesos[cuandoPesos.length - 1] === 0) cuandoPesos.pop()
  const cuandoNota = previo ? (previo.nota === nota ? cuandoNotaDe(previo) : ahora) : nota.trim() ? ahora : 0
  return { cuandoPesos, cuandoNota }
}

/** El mismo registro sin pesos ni nota, como queda al borrarlo: cada serie que tenía algo recuerda cuándo se borró. */
export function vaciarRegistro(r: Registro, cuando: number): Registro {
  return { ...r, pesos: [], nota: '', ...sellarCambios(r, [], '', cuando), actualizado: Math.max(cuando, r.actualizado) }
}

/**
 * Junta dos versiones de lo anotado el mismo día en dos dispositivos (p. ej. el profe y el
 * alumno, los dos sin señal): serie por serie gana la que se tocó último, y lo mismo con la
 * nota. Da lo mismo el orden en que lleguen: todos los dispositivos terminan iguales.
 * El id queda el de `base`.
 */
export function fusionarRegistros(base: Registro, otro: Registro): Registro {
  const largo = Math.max(base.pesos.length, otro.pesos.length, base.cuandoPesos?.length ?? 0, otro.cuandoPesos?.length ?? 0)
  const pesos: (number | null)[] = []
  const cuandoPesos: number[] = []
  for (let i = 0; i < largo; i++) {
    const a = base.pesos[i] ?? null
    const b = otro.pesos[i] ?? null
    const ca = cuandoSerie(base, i)
    const cb = cuandoSerie(otro, i)
    // Mismo milisegundo en dos dispositivos: cualquier criterio fijo sirve para que todos lleguen a lo mismo.
    const ganaOtro = cb > ca || (cb === ca && b !== null && (a === null || b > a))
    pesos.push(ganaOtro ? b : a)
    cuandoPesos.push(ganaOtro ? cb : ca)
  }
  const na = cuandoNotaDe(base)
  const nb = cuandoNotaDe(otro)
  const ganaNotaOtro = nb > na || (nb === na && otro.nota > base.nota)
  const masNuevo = otro.actualizado > base.actualizado ? otro : base
  return normalizarRegistro({
    id: base.id,
    alumnoId: base.alumnoId,
    ejercicioId: base.ejercicioId,
    fecha: base.fecha,
    clave: masNuevo.clave,
    nombre: masNuevo.nombre,
    pesos,
    nota: ganaNotaOtro ? otro.nota : base.nota,
    actualizado: Math.max(base.actualizado, otro.actualizado),
    cuandoPesos,
    cuandoNota: ganaNotaOtro ? nb : na,
  })
}

/** Sin series vacías al final (la pantalla igual muestra las que pide el ejercicio) ni "nunca" al final. */
export function normalizarRegistro(r: Registro): Registro {
  const pesos = [...r.pesos]
  while (pesos.length && pesos[pesos.length - 1] == null) pesos.pop()
  const cuandoPesos = Array.from({ length: Math.max(pesos.length, r.cuandoPesos?.length ?? 0) }, (_, i) => cuandoSerie(r, i))
  while (cuandoPesos.length && cuandoPesos[cuandoPesos.length - 1] === 0) cuandoPesos.pop()
  return { ...r, pesos, cuandoPesos, cuandoNota: cuandoNotaDe(r) }
}

/** Mismo contenido y mismas fechas por serie (no mira el id ni `actualizado`). */
export function mismoRegistro(a: Registro, b: Registro): boolean {
  const x = normalizarRegistro(a)
  const y = normalizarRegistro(b)
  const iguales = <T>(p: T[], q: T[]) => p.length === q.length && p.every((v, i) => v === q[i])
  return (
    x.clave === y.clave &&
    x.nombre === y.nombre &&
    x.nota === y.nota &&
    x.cuandoNota === y.cuandoNota &&
    iguales(x.pesos, y.pesos) &&
    iguales(x.cuandoPesos ?? [], y.cuandoPesos ?? [])
  )
}
