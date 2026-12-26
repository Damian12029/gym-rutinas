import type { Alumno, Dia, Ejercicio, Registro, Rutina } from './tipos'
import { esFechaISO, hoy } from './util'

// Lectura defensiva de alumnos y registros que vienen de afuera (una copia de seguridad o el
// servidor). Lo usan la app y el servidor: devuelven null si algo no se puede leer.

type Obj = Record<string, unknown>

export const esObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
export const esTexto = (x: unknown): x is string => typeof x === 'string'
export const esNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** Un número disparatado de series trabaría la pantalla de anotar de quien abra la rutina. */
const MAX_SERIES = 30

function leerEjercicio(x: unknown): Ejercicio | null {
  if (!esObj(x) || !esTexto(x.id) || !esTexto(x.nombre) || !esNum(x.series)) return null
  return {
    id: x.id,
    nombre: x.nombre,
    series: Math.min(x.series, MAX_SERIES),
    reps: esTexto(x.reps) ? x.reps : '',
    descanso: esTexto(x.descanso) ? x.descanso : '',
    indicaciones: esTexto(x.indicaciones) ? x.indicaciones : '',
  }
}

function leerDia(x: unknown): Dia | null {
  if (!esObj(x) || !esTexto(x.id) || !esTexto(x.nombre) || !Array.isArray(x.ejercicios)) return null
  const ejercicios = x.ejercicios.map(leerEjercicio)
  if (ejercicios.some((e) => e === null)) return null
  return { id: x.id, nombre: x.nombre, ejercicios: ejercicios as Ejercicio[] }
}

function leerRutina(x: unknown): Rutina | null {
  if (!esObj(x) || !esTexto(x.id) || !esTexto(x.nombre) || !Array.isArray(x.dias)) return null
  const dias = x.dias.map(leerDia)
  if (dias.some((d) => d === null)) return null
  return {
    id: x.id,
    nombre: x.nombre,
    creada: esFechaISO(x.creada as string) ? (x.creada as string) : hoy(),
    activa: x.activa === true,
    dias: dias as Dia[],
    ...(x.delAlumno === true ? { delAlumno: true as const } : {}),
    ...(esNum(x.actualizado) ? { actualizado: x.actualizado } : {}),
  }
}

function leerBorradas(x: Obj): Record<string, number> {
  return Object.fromEntries(Object.entries(x).filter((par): par is [string, number] => esNum(par[1])))
}

export function leerAlumno(x: unknown): Alumno | null {
  if (!esObj(x) || !esTexto(x.id) || !esTexto(x.nombre) || !Array.isArray(x.rutinas)) return null
  const rutinas = x.rutinas.map(leerRutina)
  if (rutinas.some((r) => r === null)) return null
  return {
    id: x.id,
    nombre: x.nombre,
    notas: esTexto(x.notas) ? x.notas : '',
    rutinas: rutinas as Rutina[],
    creado: esNum(x.creado) ? x.creado : 0,
    actualizado: esNum(x.actualizado) ? x.actualizado : 0,
    ...(esNum(x.cuandoActiva) ? { cuandoActiva: x.cuandoActiva } : {}),
    ...(esObj(x.rutinasBorradas) ? { rutinasBorradas: leerBorradas(x.rutinasBorradas) } : {}),
    ...(x.propia === true ? { propia: true as const } : {}),
  }
}

export function leerRegistro(x: unknown): Registro | null {
  if (
    !esObj(x) ||
    !esTexto(x.id) ||
    !esTexto(x.alumnoId) ||
    !esTexto(x.ejercicioId) ||
    !esTexto(x.clave) ||
    !esTexto(x.fecha) ||
    !esFechaISO(x.fecha) ||
    !Array.isArray(x.pesos) ||
    !x.pesos.every((p) => p === null || esNum(p))
  ) {
    return null
  }
  return {
    id: x.id,
    alumnoId: x.alumnoId,
    ejercicioId: x.ejercicioId,
    clave: x.clave,
    nombre: esTexto(x.nombre) ? x.nombre : x.clave,
    fecha: x.fecha,
    pesos: x.pesos as (number | null)[],
    nota: esTexto(x.nota) ? x.nota : '',
    actualizado: esNum(x.actualizado) ? x.actualizado : 0,
    ...(Array.isArray(x.cuandoPesos) && x.cuandoPesos.length <= 50 && x.cuandoPesos.every(esNum) ? { cuandoPesos: x.cuandoPesos as number[] } : {}),
    ...(esNum(x.cuandoNota) ? { cuandoNota: x.cuandoNota } : {}),
  }
}
