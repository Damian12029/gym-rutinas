import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { useYo } from './sincronizacion'
import type { Alumno, Rutina } from './tipos'

/**
 * Quién usa la app en este dispositivo:
 * - `profe`: lleva la lista de alumnos, conectado o no;
 * - `alumno`: entró con el link de su profe y ve solo su ficha;
 * - `solo`: sin profe, para sus propias rutinas.
 */
export type Vista = 'profe' | 'alumno' | 'solo'

/** La ficha de quien usa la app sin profe. Con más de un alumno en el dispositivo es la lista de un profe. */
export function fichaPropia(alumnos: Alumno[]): Alumno | undefined {
  return alumnos.length === 1 && alumnos[0].propia ? alumnos[0] : undefined
}

/** undefined: todavía no se sabe (solo sin conectar, hasta que responde la base). */
export function useVista(): Vista | undefined {
  const yo = useYo()
  const conectado = !!yo
  const solo = useLiveQuery(async () => !conectado && !!fichaPropia(await db.alumnos.limit(2).toArray()), [conectado])
  if (yo) return yo.rol
  return solo === undefined ? undefined : solo ? 'solo' : 'profe'
}

/** Las rutinas que armó el profe, el alumno las usa pero no las cambia. */
export function puedeCambiar(vista: Vista, rutina: Rutina): boolean {
  return vista !== 'alumno' || rutina.delAlumno === true
}
