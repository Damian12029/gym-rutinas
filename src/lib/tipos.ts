export interface Ejercicio {
  id: string
  nombre: string
  /** Series efectivas que se anotan (no cuenta el calentamiento). */
  series: number
  /** Repeticiones tal cual las escribe el entrenador: "12", "8 a 6", "12-10-8". */
  reps: string
  /** "1:30 min", "1:30 a 2 min". */
  descanso: string
  /** Texto libre: calentamiento, aproximación, técnica, biserie. */
  indicaciones: string
}

export interface Dia {
  id: string
  nombre: string
  ejercicios: Ejercicio[]
}

export interface Rutina {
  id: string
  nombre: string
  /** YYYY-MM-DD */
  creada: string
  activa: boolean
  dias: Dia[]
  /** La cargó el alumno desde su app: la cambian él y el profe. Sin esto es del profe, y el alumno solo la usa. */
  delAlumno?: true
  /** Cuándo se tocó (ms). Si el profe y el alumno cambian rutinas a la vez, gana lo último rutina por rutina. */
  actualizado?: number
}

export interface Alumno {
  id: string
  nombre: string
  notas: string
  rutinas: Rutina[]
  creado: number
  actualizado: number
  /** Versión del servidor de la que viene esta copia (solo si el dispositivo está conectado). */
  v?: number
  /** Cuándo se eligió cuál es la rutina activa (ms). */
  cuandoActiva?: number
  /** Rutinas borradas y cuándo (ms): así no vuelven desde un teléfono que todavía las tiene. */
  rutinasBorradas?: Record<string, number>
  /** Es la ficha de quien usa la app sin profe (ver vista.ts). */
  propia?: true
}

/** Lo anotado de un ejercicio en una fecha. Uno por (ejercicioId, fecha). */
export interface Registro {
  id: string
  alumnoId: string
  ejercicioId: string
  /** Nombre normalizado: une el progreso del mismo ejercicio entre rutinas. */
  clave: string
  nombre: string
  /** YYYY-MM-DD */
  fecha: string
  /** Kg por serie; null = serie sin anotar. */
  pesos: (number | null)[]
  nota: string
  actualizado: number
  /**
   * Cuándo se tocó cada serie (ms; 0 = nunca). Si el profe y el alumno anotan el mismo día en
   * dos teléfonos sin señal, al juntar gana lo último serie por serie. Puede ser más largo que
   * `pesos`: una serie borrada al final también recuerda cuándo se borró.
   */
  cuandoPesos?: number[]
  /** Cuándo se tocó la nota (ms; 0 = nunca). */
  cuandoNota?: number
}

// Salida del lector de texto pegado (sin ids).
export interface EjercicioParseado {
  nombre: string
  series: number
  reps: string
  descanso: string
  indicaciones: string
}

export interface DiaParseado {
  nombre: string
  ejercicios: EjercicioParseado[]
}

export interface RutinaParseada {
  /** Primera línea suelta antes del primer día (ej. "Rutina hipertrofia"), o "". */
  titulo: string
  dias: DiaParseado[]
}
