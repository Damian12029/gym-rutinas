import Dexie, { type EntityTable } from 'dexie'
import type { Alumno, Registro } from './tipos'

export interface Meta {
  clave: string
  valor: string
}

/** Alumno que está entrenando ahora y el día que está haciendo. Dura lo que dura la clase. */
export interface EnSala {
  alumnoId: string
  rutinaId: string
  diaId: string
  /** Llegada: ordena los botones de la barra. */
  desde: number
  /** Última vez que se anotó o se entró: pasadas unas horas sin nada, sale solo. */
  actualizado: number
}

/** Un cambio hecho en este dispositivo que falta subir al servidor. */
export interface Pendiente {
  /** 'a:<alumnoId>' o 'r:<ejercicioId>|<fecha>'. */
  clave: string
  /** Cambia con cada modificación: si cambió mientras se subía, se vuelve a subir. */
  marca: string
  alumnoId: string
  ejercicioId?: string
  fecha?: string
  /** Si se borró: cuándo. */
  baja?: number
  /** Del alumno borrado: la versión del servidor que tenía. */
  v?: number
  /** Del registro borrado: vacío, con la fecha de cada serie borrada. */
  registro?: Registro
  /** Volvió de una copia de seguridad (ver FilaAlumno en protocolo.ts). */
  restaurado?: true
}

class BaseRutinas extends Dexie {
  alumnos!: EntityTable<Alumno, 'id'>
  registros!: EntityTable<Registro, 'id'>
  meta!: EntityTable<Meta, 'clave'>
  sala!: EntityTable<EnSala, 'alumnoId'>
  pendientes!: EntityTable<Pendiente, 'clave'>

  constructor() {
    super('gym-rutinas')
    // Las rutinas, días y ejercicios viven anidados dentro del alumno: son pocos
    // y se editan juntos. Lo anotado en cada sesión va aparte porque crece sin límite.
    this.version(1).stores({
      alumnos: 'id, nombre',
      registros: 'id, alumnoId, ejercicioId, [alumnoId+clave], [alumnoId+fecha], [ejercicioId+fecha]',
      meta: 'clave',
    })
    this.version(2).stores({ sala: 'alumnoId' })
    this.version(3).stores({ pendientes: 'clave' })
  }
}

export const db = new BaseRutinas()

export async function leerMeta(clave: string): Promise<string | undefined> {
  return (await db.meta.get(clave))?.valor
}

export async function escribirMeta(clave: string, valor: string): Promise<void> {
  await db.meta.put({ clave, valor })
}
