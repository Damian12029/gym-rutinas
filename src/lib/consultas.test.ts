import { describe, expect, it } from 'vitest'
import { resumenRutina, ultimaFechaDelDia, ultimaVezEnRutina } from './consultas'
import type { Registro, Rutina } from './tipos'

const ej = (id: string) => ({ id, nombre: id, series: 3, reps: '12', descanso: '', indicaciones: '' })
const rutina: Rutina = {
  id: 'r',
  nombre: 'Rutina',
  creada: '2026-09-01',
  activa: false,
  dias: [
    { id: 'd1', nombre: 'Día 1', ejercicios: [ej('a'), ej('b')] },
    { id: 'd2', nombre: 'Día 2', ejercicios: [ej('c')] },
  ],
}

const reg = (ejercicioId: string, fecha: string): Registro => ({
  id: `${ejercicioId}-${fecha}`,
  alumnoId: 'al',
  ejercicioId,
  clave: ejercicioId,
  nombre: ejercicioId,
  fecha,
  pesos: [20],
  nota: '',
  actualizado: 0,
})

describe('resumenRutina', () => {
  const casos: { nombre: string; registros: Registro[]; esperado: ReturnType<typeof resumenRutina> }[] = [
    { nombre: 'sin nada anotado', registros: [], esperado: { entrenamientos: 0 } },
    {
      nombre: 'varios ejercicios el mismo día cuentan un entrenamiento',
      registros: [reg('a', '2026-09-02'), reg('b', '2026-09-02')],
      esperado: { entrenamientos: 1, desde: '2026-09-02', hasta: '2026-09-02' },
    },
    {
      nombre: 'desde y hasta sin importar el orden de los registros',
      registros: [reg('c', '2026-09-20'), reg('a', '2026-09-02'), reg('b', '2026-09-10')],
      esperado: { entrenamientos: 3, desde: '2026-09-02', hasta: '2026-09-20' },
    },
    {
      nombre: 'lo anotado en otra rutina (mismo nombre, otro id) no cuenta',
      registros: [reg('a', '2026-09-02'), reg('a-de-la-nueva', '2026-10-05')],
      esperado: { entrenamientos: 1, desde: '2026-09-02', hasta: '2026-09-02' },
    },
  ]
  for (const c of casos) {
    it(c.nombre, () => expect(resumenRutina(rutina, c.registros)).toEqual(c.esperado))
  }
})

describe('ultimaVezEnRutina', () => {
  const casos: { nombre: string; rutina?: Rutina; registros: Registro[]; esperado: ReturnType<typeof ultimaVezEnRutina> }[] = [
    { nombre: 'sin nada anotado: el primer día, sin fecha', registros: [], esperado: { diaId: 'd1' } },
    {
      nombre: 'el día y la fecha de lo último anotado',
      registros: [reg('a', '2026-09-02'), reg('c', '2026-09-20'), reg('b', '2026-09-10')],
      esperado: { diaId: 'd2', fecha: '2026-09-20' },
    },
    {
      nombre: 'lo anotado en otra rutina no cuenta',
      registros: [reg('a', '2026-09-02'), reg('c-de-la-nueva', '2026-10-05')],
      esperado: { diaId: 'd1', fecha: '2026-09-02' },
    },
    { nombre: 'sin días: no hay nada para mostrar', rutina: { ...rutina, dias: [] }, registros: [reg('a', '2026-09-02')], esperado: null },
  ]
  for (const c of casos) {
    it(c.nombre, () => expect(ultimaVezEnRutina(c.rutina ?? rutina, c.registros)).toEqual(c.esperado))
  }
})

describe('ultimaFechaDelDia', () => {
  it('la fecha más nueva de los ejercicios de ese día', () => {
    expect(ultimaFechaDelDia(rutina.dias[0], [reg('b', '2026-09-03'), reg('a', '2026-09-09'), reg('c', '2026-09-30')])).toBe('2026-09-09')
  })
  it('sin nada anotado en ese día', () => {
    expect(ultimaFechaDelDia(rutina.dias[1], [reg('a', '2026-09-09')])).toBeUndefined()
  })
})
