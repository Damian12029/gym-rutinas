import { db } from './db'
import type { Alumno, Dia, DiaParseado, Ejercicio, Registro, Rutina } from './tipos'
import { claveEjercicio, hoy, uid } from './util'
import { entrarEnSala } from './sala'
import { cuandoNotaDe, cuandoSerie, sellarCambios, sellarRutinas } from './protocolo'
import { anotarAlumno, anotarBajaAlumno, anotarBajaRegistro, anotarRegistro, borradoSinSubir } from './sincronizacion'

// Pide al navegador que no borre los datos si el teléfono se queda sin espacio.
let persistenciaPedida = false
export async function pedirPersistencia(forzar = false): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    if (persistenciaPedida && !forzar) return false
    persistenciaPedida = true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

// ---------- Alumnos ----------

/** `propia`: es la ficha de quien usa la app, sin profe. */
export async function crearAlumno(nombre: string, { propia = false }: { propia?: boolean } = {}): Promise<string> {
  const ahora = Date.now()
  const alumno: Alumno = { id: uid(), nombre: nombre.trim(), notas: '', rutinas: [], creado: ahora, actualizado: ahora, ...(propia ? { propia: true as const } : {}) }
  await db.transaction('rw', db.alumnos, db.pendientes, async () => {
    await db.alumnos.add(alumno)
    await anotarAlumno(alumno.id)
  })
  void pedirPersistencia()
  return alumno.id
}

export async function modificarAlumno(id: string, cambio: (a: Alumno) => void): Promise<void> {
  await db.transaction('rw', db.alumnos, db.pendientes, async () => {
    const alumno = await db.alumnos.get(id)
    if (!alumno) throw new Error('El alumno ya no existe')
    const previo = JSON.parse(JSON.stringify(alumno)) as Alumno
    cambio(alumno)
    alumno.actualizado = Date.now()
    await db.alumnos.put(sellarRutinas(previo, alumno, alumno.actualizado))
    await anotarAlumno(id)
  })
}

/** Con un solo alumno cargado: es uno mismo (la app abre en sus rutinas) o el primero de una lista. */
export async function usarParaMi(id: string, propia: boolean): Promise<void> {
  await modificarAlumno(id, (a) => {
    if (propia) a.propia = true
    else delete a.propia
  })
}

export async function borrarAlumno(id: string): Promise<void> {
  await db.transaction('rw', [db.alumnos, db.registros, db.sala, db.pendientes], async () => {
    const alumno = await db.alumnos.get(id)
    await db.registros.where('alumnoId').equals(id).delete()
    await db.sala.delete(id)
    await db.alumnos.delete(id)
    if (alumno) await anotarBajaAlumno(alumno, Date.now())
  })
}

// ---------- Rutinas ----------

export function diasDesdeTexto(dias: DiaParseado[]): Dia[] {
  return dias.map((d) => ({
    id: uid(),
    nombre: d.nombre,
    ejercicios: d.ejercicios.map((e) => ({ id: uid(), ...e })),
  }))
}

/** Copia días de otra rutina con ids nuevos (lo anotado no se copia). */
export function clonarDias(dias: Dia[]): Dia[] {
  return dias.map((d) => ({
    id: uid(),
    nombre: d.nombre,
    ejercicios: d.ejercicios.map((e) => ({ ...e, id: uid() })),
  }))
}

export function ejercicioVacio(): Ejercicio {
  return { id: uid(), nombre: '', series: 3, reps: '', descanso: '', indicaciones: '' }
}

/**
 * Crea la rutina como activa; las anteriores quedan guardadas sin borrar lo anotado.
 * `delAlumno`: la carga el alumno desde su app (después la puede cambiar él, además del profe).
 */
export async function crearRutina(alumnoId: string, nombre: string, dias: Dia[], { delAlumno = false }: { delAlumno?: boolean } = {}): Promise<string> {
  const rutina: Rutina = {
    id: uid(),
    nombre: nombre.trim() || 'Rutina',
    creada: hoy(),
    activa: true,
    dias: dias.length ? dias : [{ id: uid(), nombre: 'Día 1', ejercicios: [] }],
    ...(delAlumno ? { delAlumno: true as const } : {}),
  }
  await modificarAlumno(alumnoId, (a) => {
    for (const r of a.rutinas) r.activa = false
    a.rutinas.unshift(rutina)
  })
  return rutina.id
}

export async function modificarRutina(alumnoId: string, rutinaId: string, cambio: (r: Rutina) => void): Promise<void> {
  await modificarAlumno(alumnoId, (a) => {
    const rutina = a.rutinas.find((r) => r.id === rutinaId)
    if (!rutina) throw new Error('La rutina ya no existe')
    cambio(rutina)
  })
}

export async function activarRutina(alumnoId: string, rutinaId: string): Promise<void> {
  await modificarAlumno(alumnoId, (a) => {
    for (const r of a.rutinas) r.activa = r.id === rutinaId
  })
}

export async function borrarRutina(alumnoId: string, rutinaId: string): Promise<void> {
  await modificarAlumno(alumnoId, (a) => {
    a.rutinas = a.rutinas.filter((r) => r.id !== rutinaId)
  })
}

export function mover<T>(lista: T[], indice: number, delta: number): void {
  const destino = indice + delta
  if (indice < 0 || destino < 0 || destino >= lista.length) return
  const [item] = lista.splice(indice, 1)
  lista.splice(destino, 0, item)
}

// ---------- Días ----------

export async function agregarDia(alumnoId: string, rutinaId: string): Promise<string> {
  const id = uid()
  await modificarRutina(alumnoId, rutinaId, (r) => {
    // Siguiente al mayor "Día N" que haya: con la cantidad sola, borrar un día intermedio repetía nombres.
    const mayor = Math.max(r.dias.length, ...r.dias.map((d) => Number(/^d[ií]a\s*(\d+)/i.exec(d.nombre)?.[1] ?? 0)))
    r.dias.push({ id, nombre: `Día ${mayor + 1}`, ejercicios: [] })
  })
  return id
}

export async function modificarDia(alumnoId: string, rutinaId: string, diaId: string, cambio: (d: Dia, r: Rutina) => void): Promise<void> {
  await modificarRutina(alumnoId, rutinaId, (r) => {
    const dia = r.dias.find((d) => d.id === diaId)
    if (!dia) throw new Error('El día ya no existe')
    cambio(dia, r)
  })
}

export async function moverDia(alumnoId: string, rutinaId: string, diaId: string, delta: number): Promise<void> {
  await modificarRutina(alumnoId, rutinaId, (r) => {
    mover(
      r.dias,
      r.dias.findIndex((d) => d.id === diaId),
      delta,
    )
  })
}

export async function borrarDia(alumnoId: string, rutinaId: string, diaId: string): Promise<void> {
  await modificarRutina(alumnoId, rutinaId, (r) => {
    r.dias = r.dias.filter((d) => d.id !== diaId)
  })
}

// ---------- Ejercicios ----------

/**
 * Alta o edición. Si cambia el nombre de un ejercicio con historial:
 * - corrección (`esOtro` false): lo anotado pasa al nombre nuevo;
 * - reemplazo (`esOtro` true): entra un ejercicio nuevo en el mismo lugar y lo anotado
 *   queda con el nombre viejo, para que el progreso de uno no se mezcle con el del otro.
 */
export async function guardarEjercicio(
  alumnoId: string,
  rutinaId: string,
  diaId: string,
  ejercicio: Ejercicio,
  { esOtro = false }: { esOtro?: boolean } = {},
): Promise<void> {
  const limpio: Ejercicio = {
    ...ejercicio,
    id: esOtro ? uid() : ejercicio.id,
    nombre: ejercicio.nombre.trim(),
    reps: ejercicio.reps.trim(),
    descanso: ejercicio.descanso.trim(),
    indicaciones: ejercicio.indicaciones.trim(),
    series: Math.min(10, Math.max(1, Math.round(ejercicio.series) || 1)),
  }
  await db.transaction('rw', db.alumnos, db.registros, db.pendientes, async () => {
    await modificarDia(alumnoId, rutinaId, diaId, (d) => {
      const i = d.ejercicios.findIndex((e) => e.id === ejercicio.id)
      if (i >= 0) d.ejercicios[i] = limpio
      else d.ejercicios.push(limpio)
    })
    if (esOtro) return
    const clave = claveEjercicio(limpio.nombre)
    const ahora = Date.now()
    const cambiados: Registro[] = []
    // `actualizado` nuevo solo en lo que cambia: restaurar una copia decide por esa fecha.
    await db.registros
      .where('ejercicioId')
      .equals(limpio.id)
      .modify((r) => {
        if (r.clave === clave && r.nombre === limpio.nombre) return
        r.clave = clave
        r.nombre = limpio.nombre
        r.actualizado = ahora
        cambiados.push(r)
      })
    for (const r of cambiados) await anotarRegistro(r)
  })
}

export async function moverEjercicio(alumnoId: string, rutinaId: string, diaId: string, ejercicioId: string, delta: number): Promise<void> {
  await modificarDia(alumnoId, rutinaId, diaId, (d) => {
    mover(
      d.ejercicios,
      d.ejercicios.findIndex((e) => e.id === ejercicioId),
      delta,
    )
  })
}

export async function borrarEjercicio(alumnoId: string, rutinaId: string, diaId: string, ejercicioId: string): Promise<void> {
  await modificarDia(alumnoId, rutinaId, diaId, (d) => {
    d.ejercicios = d.ejercicios.filter((e) => e.id !== ejercicioId)
  })
}

// ---------- Lo anotado ----------

/** Hasta cuántas series se guardan por ejercicio (el servidor acepta hasta 30). */
const MAX_SERIES_GUARDADAS = 30

/**
 * Lo que se tocó en la tarjeta: solo esas series y, si viene, la nota. `cuando` es el momento en
 * que se escribió (no el de la grabación, que puede demorar si la base está ocupada).
 */
export interface CambioRegistro {
  pesos?: Record<number, number | null>
  nota?: string
  cuando: number
}

function mismasSeries(a: (number | null)[], b: (number | null)[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? null) !== (b[i] ?? null)) return false
  return true
}

/**
 * Un registro por ejercicio y fecha. Se aplica solo lo que se tocó sobre lo que ya hay en la
 * base, y solo si es más nuevo que lo que hay: si la pantalla quedó atrasada (la base tardó en
 * responder o llegó algo de otro dispositivo), las otras series no se pisan con lo viejo.
 * Si queda sin pesos ni nota, se borra.
 */
export async function guardarRegistro(p: {
  alumnoId: string
  ejercicio: Pick<Ejercicio, 'id' | 'nombre' | 'series'>
  fecha: string
  cambio: CambioRegistro
  /** Si se anota hoy: el alumno entra (o sigue) en sala con ese día. */
  sala?: { rutinaId: string; diaId: string }
}): Promise<void> {
  const { cuando } = p.cambio
  let quedoAnotado = false

  await db.transaction('rw', db.registros, db.pendientes, async () => {
    const existente = await db.registros.where('[ejercicioId+fecha]').equals([p.ejercicio.id, p.fecha]).first()
    // Si se borró todo y falta subirlo, se sigue desde ahí: tiene cuándo se borró cada serie. Sin eso, al
    // sincronizar vuelven las que no se anotan de nuevo (y la nota).
    const previo = existente ?? (await borradoSinSubir(p.ejercicio.id, p.fecha))
    const pesos = [...(previo?.pesos ?? [])]
    for (const [k, valor] of Object.entries(p.cambio.pesos ?? {})) {
      const i = Number(k)
      if (!Number.isInteger(i) || i < 0 || i >= MAX_SERIES_GUARDADAS) continue
      if (previo && cuandoSerie(previo, i) > cuando) continue
      while (pesos.length < i) pesos.push(null)
      pesos[i] = valor
    }
    // Las series extra vacías al final no suman nada.
    while (pesos.length > p.ejercicio.series && pesos[pesos.length - 1] == null) pesos.pop()
    const notaNueva = p.cambio.nota !== undefined && !(previo && cuandoNotaDe(previo) > cuando)
    const nota = notaNueva ? (p.cambio.nota ?? '') : (previo?.nota ?? '')
    const vacio = pesos.every((x) => x == null) && !nota.trim()
    quedoAnotado = !vacio
    if (vacio && !existente) return
    if (existente && mismasSeries(existente.pesos, pesos) && existente.nota === nota) return

    const registro: Registro = {
      id: previo?.id ?? uid(),
      alumnoId: p.alumnoId,
      ejercicioId: p.ejercicio.id,
      clave: claveEjercicio(p.ejercicio.nombre),
      nombre: p.ejercicio.nombre,
      fecha: p.fecha,
      pesos: vacio ? [] : pesos,
      nota: vacio ? '' : nota,
      actualizado: Math.max(Date.now(), previo?.actualizado ?? 0),
      // Cuándo se tocó cada serie: si el profe y el alumno anotan lo mismo sin señal, al juntar gana lo último.
      ...sellarCambios(previo, vacio ? [] : pesos, vacio ? '' : nota, cuando),
    }
    if (vacio && existente) {
      await db.registros.delete(existente.id)
      await anotarBajaRegistro(registro)
      return
    }
    await db.registros.put(registro)
    await anotarRegistro(registro)
  })
  void pedirPersistencia()
  if (p.sala && quedoAnotado) await entrarEnSala(p.alumnoId, p.sala.rutinaId, p.sala.diaId)
}
