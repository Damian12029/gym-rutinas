import { beforeEach, describe, expect, it, vi } from 'vitest'
import { guardarRegistro } from './datos'
import { fusionarRegistros } from './protocolo'
import type { Registro } from './tipos'

/** La base en memoria: solo lo que usa guardarRegistro. */
const base = vi.hoisted(() => {
  type Fila = Record<string, unknown>
  const tabla = (pk: string) => {
    const filas = new Map<string, Fila>()
    return {
      filas,
      get: async (k: string) => filas.get(k),
      put: async (x: Fila) => void filas.set(String(x[pk]), structuredClone(x)),
      delete: async (k: string) => void filas.delete(k),
      where: () => ({
        equals: ([ejercicioId, fecha]: string[]) => ({
          first: async () => [...filas.values()].find((r) => r.ejercicioId === ejercicioId && r.fecha === fecha),
        }),
      }),
    }
  }
  return { registros: tabla('id'), pendientes: tabla('clave'), transaction: async (...a: unknown[]) => (a.at(-1) as () => Promise<void>)() }
})
vi.mock('./db', () => ({ db: base }))

const ejercicio = { id: 'e', nombre: 'Press', series: 3, reps: '10', descanso: '', indicaciones: '' }
let reloj = Date.now()
const anotar = (pesos: Record<number, number | null>, nota?: string) =>
  guardarRegistro({ alumnoId: 'a', ejercicio, fecha: '2026-12-26', cambio: { pesos, nota, cuando: ++reloj } })
const anotado = () => [...base.registros.filas.values()][0] as unknown as Registro
/** Se subió: acá no queda nada pendiente y el servidor tiene esto. */
const subir = (): Registro => {
  base.pendientes.filas.clear()
  return anotado()
}
/** Como se borra en la pantalla: de a un campo. */
const borrarTodo = async () => {
  for (const i of [0, 1, 2]) await anotar({ [i]: null })
  await anotar({}, '')
}

describe('borrar todo lo anotado y anotar menos antes de que sincronice', () => {
  let servidor: Registro

  beforeEach(async () => {
    base.registros.filas.clear()
    base.pendientes.filas.clear()
    await anotar({ 0: 40, 1: 42.5, 2: 45 }, 'Me molestó el hombro')
    servidor = subir()
    await borrarTodo()
  })

  it('no vuelven los pesos ni la nota que se borraron', async () => {
    expect(anotado()).toBeUndefined()
    await anotar({ 0: 50 })
    expect(anotado()).toMatchObject({ pesos: [50], nota: '' })
    expect(fusionarRegistros(servidor, anotado())).toMatchObject({ pesos: [50], nota: '' })
  })

  it('tampoco si se borra todo otra vez', async () => {
    await anotar({ 0: 50 })
    await borrarTodo()
    await anotar({ 1: 60 })
    expect(fusionarRegistros(servidor, anotado())).toMatchObject({ pesos: [null, 60], nota: '' })
  })

  it('lo que otro anotó después del borrado queda', async () => {
    const [a, , c] = servidor.cuandoPesos ?? []
    const delOtro: Registro = { ...servidor, pesos: [40, 43, 45], cuandoPesos: [a, ++reloj, c] }
    await anotar({ 0: 50 })
    expect(fusionarRegistros(delOtro, anotado()).pesos).toEqual([50, 43])
  })
})
