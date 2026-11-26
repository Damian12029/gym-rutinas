import { describe, expect, it } from 'vitest'
import type { Registro } from './tipos'
import { formatearCodigo, fusionarRegistros, mismoRegistro, normalizarCodigo, sellarCambios, vaciarRegistro } from './protocolo'

const T = 1_000_000

function reg(pesos: (number | null)[], extra: Partial<Registro> = {}): Registro {
  return { id: 'r1', alumnoId: 'a', ejercicioId: 'e', clave: 'press', nombre: 'Press', fecha: '2026-11-25', pesos, nota: '', actualizado: T, ...extra }
}

function guardar(previo: Registro | undefined, pesos: (number | null)[], cuando: number, nota = previo?.nota ?? ''): Registro {
  return { ...reg(pesos), nota, actualizado: cuando, ...sellarCambios(previo, pesos, nota, cuando) }
}

describe('sellarCambios', () => {
  it('en un registro nuevo, solo las series anotadas llevan fecha', () => {
    expect(sellarCambios(undefined, [40, null, 44], '', T)).toEqual({ cuandoPesos: [T, 0, T], cuandoNota: 0 })
  })

  it('al editar, lo que no cambió conserva su fecha', () => {
    const primero = guardar(undefined, [40, 42], T)
    expect(sellarCambios(primero, [40, 45, 47], '', T + 10).cuandoPesos).toEqual([T, T + 10, T + 10])
  })

  it('borrar una serie también es un cambio', () => {
    const primero = guardar(undefined, [40, 42, 44], T)
    expect(sellarCambios(primero, [40, 42], '', T + 5).cuandoPesos).toEqual([T, T, T + 5])
  })

  it('lo anotado antes de esta versión cuenta desde su última modificación', () => {
    const viejo = reg([40, null, 44], { actualizado: T - 50 })
    expect(sellarCambios(viejo, [40, null, 46], '', T).cuandoPesos).toEqual([T - 50, 0, T])
  })
})

describe('fusionarRegistros', () => {
  const base = guardar(undefined, [40, 42], T)
  const delProfe = guardar(base, [40, 45, 47], T + 10)
  const delAlumno = guardar(base, [40, 42, 48, 50], T + 20)

  it('gana lo último serie por serie', () => {
    expect(fusionarRegistros(delProfe, delAlumno).pesos).toEqual([40, 45, 48, 50])
  })

  it('da lo mismo el orden', () => {
    expect(mismoRegistro(fusionarRegistros(delProfe, delAlumno), fusionarRegistros(delAlumno, delProfe))).toBe(true)
  })

  it('juntar dos veces lo mismo no cambia nada', () => {
    const junto = fusionarRegistros(delProfe, delAlumno)
    expect(mismoRegistro(fusionarRegistros(junto, delAlumno), junto)).toBe(true)
  })

  it('un borrado se lleva lo anterior y deja lo anotado después', () => {
    const borrado = vaciarRegistro(base, T + 10)
    const despues = guardar(base, [41, 42, 44], T + 20)
    expect(fusionarRegistros(borrado, despues).pesos).toEqual([41, null, 44])
  })

  it('la nota: la última que se tocó', () => {
    const conNota = guardar(base, [40, 42], T + 5, 'subir peso')
    expect(fusionarRegistros(conNota, delAlumno).nota).toBe('subir peso')
  })
})

describe('códigos', () => {
  it('se escriben con guión y se leen sin importar mayúsculas ni espacios', () => {
    expect(formatearCodigo('abcdefghjk')).toBe('ABCDE-FGHJK')
    expect(normalizarCodigo(' abcde-fghjk ')).toBe('ABCDEFGHJK')
  })
})
