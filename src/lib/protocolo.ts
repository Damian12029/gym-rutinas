import type { Alumno, Registro, Rutina } from './tipos'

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
  /**
   * Volvió de una copia de seguridad en un dispositivo que no lo tenía. Sus fechas son las de la copia,
   * más viejas que el borrado: sin esta marca, el servidor lo seguiría dando por borrado.
   */
  restaurado?: true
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
  /** Volvió de una copia de seguridad (ver FilaAlumno). */
  restaurado?: true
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

// ---------- Las rutinas en dos dispositivos ----------

/** Lo que tiene adentro una rutina, para saber si cambió. Cuál es la activa va aparte. */
function contenidoRutina(r: Rutina): string {
  return JSON.stringify([
    r.nombre,
    r.creada,
    r.dias.map((d) => [d.id, d.nombre, d.ejercicios.map((e) => [e.id, e.nombre, e.series, e.reps, e.descanso, e.indicaciones])]),
  ])
}

function idActiva(a: Alumno): string | undefined {
  return a.rutinas.find((r) => r.activa)?.id
}

/**
 * La ficha después de un cambio, con su fecha en lo que cambió: cada rutina tocada, las que se
 * borraron y cuál es la activa. La fecha es siempre mayor que la que había, aunque el reloj de este
 * teléfono atrase: lo que se cambia mirando una versión le gana a esa versión.
 */
export function sellarRutinas(previo: Alumno, nuevo: Alumno, ahora: number): Alumno {
  const despuesDe = (cuando: number | undefined) => Math.max(ahora, (cuando ?? 0) + 1)
  const antes = new Map(previo.rutinas.map((r) => [r.id, r]))
  const rutinas = nuevo.rutinas.map((r) => {
    const p = antes.get(r.id)
    antes.delete(r.id)
    const yaSellada = !p || (r.actualizado ?? 0) > (p.actualizado ?? 0)
    return yaSellada || contenidoRutina(r) === contenidoRutina(p) ? r : { ...r, actualizado: despuesDe(p.actualizado) }
  })
  const borradas: Record<string, number> = { ...previo.rutinasBorradas, ...nuevo.rutinasBorradas }
  for (const p of antes.values()) if ((borradas[p.id] ?? 0) <= (p.actualizado ?? 0)) borradas[p.id] = despuesDe(p.actualizado)
  const otraActiva = idActiva(nuevo) !== idActiva(previo) && (nuevo.cuandoActiva ?? 0) <= (previo.cuandoActiva ?? 0)
  return {
    ...nuevo,
    rutinas,
    ...(Object.keys(borradas).length ? { rutinasBorradas: borradas } : {}),
    ...(otraActiva ? { cuandoActiva: despuesDe(previo.cuandoActiva) } : {}),
  }
}

/**
 * Junta dos versiones de la ficha cambiadas en dos dispositivos (p. ej. el profe corrige una rutina
 * mientras el alumno carga otra): rutina por rutina gana la que se tocó último, y lo que uno todavía
 * no vio del otro queda. El nombre y las notas salen de la versión más nueva.
 */
export function fusionarAlumnos(base: Alumno, otro: Alumno): Alumno {
  const [nuevo, viejo] = otro.actualizado > base.actualizado ? [otro, base] : [base, otro]

  const borradas: Record<string, number> = { ...base.rutinasBorradas }
  for (const [id, cuando] of Object.entries(otro.rutinasBorradas ?? {})) borradas[id] = Math.max(cuando, borradas[id] ?? 0)

  const delViejo = new Map(viejo.rutinas.map((r) => [r.id, r]))
  const todas = nuevo.rutinas.map((r) => {
    const v = delViejo.get(r.id)
    delViejo.delete(r.id)
    return v && (v.actualizado ?? 0) > (r.actualizado ?? 0) ? v : r
  })
  // La lista va de la más nueva a la más vieja: las que están de un solo lado entran en su lugar.
  for (const r of [...delViejo.values()].reverse()) {
    const i = todas.findIndex((x) => x.creada <= r.creada)
    todas.splice(i < 0 ? todas.length : i, 0, r)
  }
  const rutinas = todas.filter((r) => (r.actualizado ?? 0) >= (borradas[r.id] ?? 0))

  // La activa es la última que se eligió. Si justo se borró, la del otro lado.
  const cuandoBase = base.cuandoActiva ?? 0
  const cuandoOtro = otro.cuandoActiva ?? 0
  const [manda, sino] = cuandoOtro === cuandoBase ? [nuevo, viejo] : cuandoOtro > cuandoBase ? [otro, base] : [base, otro]
  const activa = [idActiva(manda), idActiva(sino)].find((id) => rutinas.some((r) => r.id === id))
  const cuandoActiva = Math.max(cuandoBase, cuandoOtro)

  return {
    ...nuevo,
    rutinas: rutinas.map((r) => (r.activa === (r.id === activa) ? r : { ...r, activa: r.id === activa })),
    ...(Object.keys(borradas).length ? { rutinasBorradas: borradas } : {}),
    ...(cuandoActiva ? { cuandoActiva } : {}),
  }
}

/**
 * Lo que mandó el alumno, junto con lo que hay. Puede cargar rutinas, cambiar cualquiera (también las
 * del profe: gana la que se tocó último) y elegir cuál usa. Borrar, solo las que cargó él. Lo demás
 * (su nombre, las notas, quién cargó cada rutina) queda como en `base`, aunque la copia de su
 * teléfono sea vieja o diga otra cosa.
 */
export function fusionarDelAlumno(base: Alumno, propuesto: Alumno): Alumno {
  const actuales = new Map(base.rutinas.map((r) => [r.id, r]))
  const rutinas = propuesto.rutinas.flatMap((r): Rutina[] => {
    const actual = actuales.get(r.id)
    // Una del profe que ya no está la borró el profe: no vuelve.
    if (!actual) return r.delAlumno ? [r] : []
    const { delAlumno: _, ...cambiada } = r
    return [actual.delAlumno ? { ...cambiada, delAlumno: true } : cambiada]
  })
  const borradas = Object.entries(propuesto.rutinasBorradas ?? {}).filter(([id]) => actuales.get(id)?.delAlumno)
  return fusionarAlumnos(base, { ...base, rutinas, cuandoActiva: propuesto.cuandoActiva, rutinasBorradas: Object.fromEntries(borradas) })
}

/** Mismos datos, mismas rutinas y misma activa: no hay nada para guardar. */
export function mismoAlumno(a: Alumno, b: Alumno): boolean {
  const huella = (x: Alumno) =>
    JSON.stringify([
      x.nombre,
      x.notas,
      x.cuandoActiva ?? 0,
      Object.entries(x.rutinasBorradas ?? {}).sort(),
      x.rutinas.map((r) => [r.id, r.activa, r.actualizado ?? 0, !!r.delAlumno, contenidoRutina(r)]),
    ])
  return huella(a) === huella(b)
}
