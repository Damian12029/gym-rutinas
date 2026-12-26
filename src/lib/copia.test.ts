import { describe, expect, it } from 'vitest'
import { juntarFichaPropia, leerCopia, type Copia } from './copia'
import type { Alumno, Registro, Rutina } from './tipos'

const rutina = (id: string, extra: Partial<Rutina> = {}): Rutina => ({
  id,
  nombre: id,
  creada: '2026-12-01',
  activa: false,
  dias: [{ id: `d-${id}`, nombre: 'Día 1', ejercicios: [{ id: `e-${id}`, nombre: 'Press', series: 3, reps: '10', descanso: '', indicaciones: '' }] }],
  ...extra,
})
const ficha = (id: string, rutinas: Rutina[], extra: Partial<Alumno> = {}): Alumno => ({ id, nombre: 'Fede', notas: '', creado: 1, actualizado: 1000, rutinas, propia: true, ...extra })
const registro = (alumnoId: string, rutinaId: string): Registro => ({
  id: `r-${rutinaId}`,
  alumnoId,
  ejercicioId: `e-${rutinaId}`,
  clave: 'press',
  nombre: 'Press',
  fecha: '2026-12-10',
  pesos: [40, 40, 45],
  nota: '',
  actualizado: 1000,
})
const copia = (alumnos: Alumno[], registros: Registro[] = []): Copia => ({ app: 'gym-rutinas', version: 1, exportado: '2026-12-20T12:00:00.000Z', alumnos, registros })
const nombres = (a: Alumno) => a.rutinas.map((r) => `${r.nombre}${r.activa ? '*' : ''}`)

describe('copia de quien la usa sin profe', () => {
  const vieja = ficha('viejo', [rutina('pecho', { activa: true })], { notas: 'Hombro izquierdo', cuandoActiva: 900 })

  it('conserva todo al guardarla y leerla', () => {
    const completa = copia(
      [ficha('viejo', [rutina('pecho', { activa: true, delAlumno: true, actualizado: 950 })], { cuandoActiva: 900, rutinasBorradas: { otra: 800 } })],
      [registro('viejo', 'pecho')],
    )
    expect(leerCopia(JSON.stringify(completa))).toEqual(completa)
  })

  it('en un teléfono nuevo donde ya puso su nombre, sus rutinas y lo anotado quedan en esa ficha', () => {
    const nueva = ficha('nuevo', [], { actualizado: 5000 })
    const r = juntarFichaPropia(copia([vieja], [registro('viejo', 'pecho')]), [nueva])
    expect(r.alumnos.map((a) => [a.id, a.notas, nombres(a), a.propia])).toEqual([['nuevo', 'Hombro izquierdo', ['pecho*'], true]])
    expect(r.alumnos[0].actualizado).toBeGreaterThan(5000)
    expect(r.registros.map((x) => [x.alumnoId, x.pesos])).toEqual([['nuevo', [40, 40, 45]]])
  })

  it('si acá ya cargó otra rutina, quedan las dos y sigue en uso la de acá', () => {
    const conRutina = ficha('nuevo', [rutina('piernas', { activa: true, creada: '2026-12-24' })], { actualizado: 5000, cuandoActiva: 5000 })
    const r = juntarFichaPropia(copia([vieja]), [conRutina])
    expect(nombres(r.alumnos[0])).toEqual(['piernas*', 'pecho'])
    // Restaurarla de nuevo no cambia nada.
    expect(juntarFichaPropia(copia([vieja]), r.alumnos).alumnos).toEqual([])
  })

  it('una lista de alumnos no se junta con nadie', () => {
    const lista = copia([ficha('a', [], { propia: undefined }), ficha('b', [], { propia: undefined })])
    expect(juntarFichaPropia(lista, [vieja])).toBe(lista)
    expect(juntarFichaPropia(copia([vieja]), lista.alumnos).alumnos).toEqual([vieja])
    expect(juntarFichaPropia(copia([vieja]), []).alumnos).toEqual([vieja])
  })
})
