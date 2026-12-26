import { db, escribirMeta } from './db'
import type { Alumno, Registro } from './tipos'
import { hoy } from './util'
import { esObj, esTexto, leerAlumno, leerRegistro } from './validar'
import { anotarAlumno, anotarRegistro, bajarTodoDeNuevo } from './sincronizacion'
import { fusionarAlumnos, mismoAlumno } from './protocolo'
import { fichaPropia } from './vista'

export interface Copia {
  app: 'gym-rutinas'
  version: 1
  exportado: string
  alumnos: Alumno[]
  registros: Registro[]
}

export interface ResultadoRestauracion {
  alumnosNuevos: number
  alumnosActualizados: number
  registrosNuevos: number
  registrosActualizados: number
}

export const META_ULTIMA_COPIA = 'ultimaCopia'

export async function armarCopia(): Promise<Copia> {
  const [alumnos, registros] = await db.transaction('r', db.alumnos, db.registros, () => Promise.all([db.alumnos.toArray(), db.registros.toArray()]))
  return { app: 'gym-rutinas', version: 1, exportado: new Date().toISOString(), alumnos, registros }
}

/**
 * Chrome en Android no comparte archivos .json (solo pdf, imágenes, txt...): para mandarla
 * por WhatsApp o Drive va como .txt. El contenido es el mismo y Restaurar acepta los dos.
 */
export function archivoDeCopia(copia: Copia, formato: 'json' | 'txt' = 'json'): File {
  return new File([JSON.stringify(copia)], `rutinas-copia-${hoy()}.${formato}`, {
    type: formato === 'json' ? 'application/json' : 'text/plain',
  })
}

export async function marcarCopiaHecha(): Promise<void> {
  await escribirMeta(META_ULTIMA_COPIA, hoy())
}

// ---------- Validación del archivo ----------

const NO_ES_COPIA = 'Ese archivo no es una copia de Rutinas.'

export function leerCopia(texto: string): Copia {
  let crudo: unknown
  try {
    crudo = JSON.parse(texto)
  } catch {
    throw new Error(NO_ES_COPIA)
  }
  if (!esObj(crudo) || crudo.app !== 'gym-rutinas' || !Array.isArray(crudo.alumnos) || !Array.isArray(crudo.registros)) {
    throw new Error(NO_ES_COPIA)
  }
  if (crudo.version !== 1) throw new Error('La copia es de una versión más nueva de la app. Actualizá la app y probá de nuevo.')
  const alumnos = crudo.alumnos.map(leerAlumno)
  const registros = crudo.registros.map(leerRegistro)
  if (alumnos.some((a) => a === null) || registros.some((r) => r === null)) {
    throw new Error('La copia está dañada: tiene datos que no se pueden leer.')
  }
  return {
    app: 'gym-rutinas',
    version: 1,
    exportado: esTexto(crudo.exportado) ? crudo.exportado : '',
    alumnos: alumnos as Alumno[],
    registros: registros as Registro[],
  }
}

/**
 * Sin profe hay una sola ficha por teléfono. Si acá ya empezó una (p. ej. teléfono nuevo) y la
 * copia trae la de antes, se juntan en la de acá: si no, quedarían como dos alumnos.
 */
export function juntarFichaPropia(copia: Copia, deAca: Alumno[]): Copia {
  const aca = fichaPropia(deAca)
  const otra = fichaPropia(copia.alumnos)
  if (!aca || !otra || aca.id === otra.id) return copia
  const junto: Alumno = { ...fusionarAlumnos(aca, otra), id: aca.id, notas: aca.notas || otra.notas }
  return {
    ...copia,
    alumnos: mismoAlumno(junto, aca) ? [] : [{ ...junto, actualizado: Math.max(Date.now(), aca.actualizado + 1) }],
    registros: copia.registros.map((r) => ({ ...r, alumnoId: aca.id })),
  }
}

/**
 * Suma la copia a lo que ya hay. Si algo está en los dos lados (una rutina, lo anotado de un día),
 * queda la versión modificada más recientemente, así restaurar una copia vieja no pisa lo nuevo.
 * Lo que acá no estaba porque se había borrado vuelve en todos los dispositivos conectados.
 */
export async function restaurarCopia(archivo: Copia): Promise<ResultadoRestauracion> {
  const res: ResultadoRestauracion = { alumnosNuevos: 0, alumnosActualizados: 0, registrosNuevos: 0, registrosActualizados: 0 }
  await db.transaction('rw', db.alumnos, db.registros, db.pendientes, db.meta, async () => {
    const deAca = await db.alumnos.toArray()
    const copia = juntarFichaPropia(archivo, deAca)
    const alumnosActuales = new Map(deAca.map((a) => [a.id, a]))
    const alumnos = copia.alumnos.flatMap((a): Alumno[] => {
      const actual = alumnosActuales.get(a.id)
      if (!actual) {
        res.alumnosNuevos++
        return [a]
      }
      const junto = fusionarAlumnos(actual, a)
      if (mismoAlumno(junto, actual)) return []
      res.alumnosActualizados++
      return [{ ...junto, v: actual.v }]
    })
    await db.alumnos.bulkPut(alumnos)
    for (const a of alumnos) await anotarAlumno(a.id, !alumnosActuales.has(a.id))

    // Un registro por ejercicio y fecha: si la copia trae otro para el mismo día
    // (anotado en otro teléfono), gana el más reciente y el otro se borra.
    const porId = new Map<string, Registro>()
    const porEjercicioFecha = new Map<string, Registro>()
    for (const r of await db.registros.toArray()) {
      porId.set(r.id, r)
      porEjercicioFecha.set(`${r.ejercicioId}|${r.fecha}`, r)
    }
    const aGuardar: Registro[] = []
    const noEstaban = new Set<Registro>()
    const aBorrar: string[] = []
    for (const r of copia.registros) {
      const clave = `${r.ejercicioId}|${r.fecha}`
      const actual = porId.get(r.id) ?? porEjercicioFecha.get(clave)
      if (actual && r.actualizado <= actual.actualizado) continue
      if (!actual) {
        res.registrosNuevos++
        noEstaban.add(r)
      } else {
        res.registrosActualizados++
        if (actual.id !== r.id) aBorrar.push(actual.id)
      }
      porId.set(r.id, r)
      porEjercicioFecha.set(clave, r)
      aGuardar.push(r)
    }
    await db.registros.bulkDelete(aBorrar)
    await db.registros.bulkPut(aGuardar)
    for (const r of aGuardar) await anotarRegistro(r, noEstaban.has(r))
    if (alumnos.length || aGuardar.length) await bajarTodoDeNuevo()
  })
  return res
}
