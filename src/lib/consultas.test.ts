import { describe, expect, it } from 'vitest'
import { resumenRutina } from './consultas'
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
