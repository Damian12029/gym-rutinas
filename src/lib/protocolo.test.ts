import { describe, expect, it } from 'vitest'
import type { Alumno, Registro, Rutina } from './tipos'
import {
  formatearCodigo,
  fusionarAlumnos,
  fusionarDelAlumno,
  fusionarRegistros,
  mismoAlumno,
  mismoRegistro,
  normalizarCodigo,
  sellarCambios,
  sellarRutinas,
  vaciarRegistro,
} from './protocolo'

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

describe('rutinas cambiadas en dos dispositivos', () => {
  const rutina = (id: string, extra: Partial<Rutina> = {}): Rutina => ({
    id,
    nombre: id,
    creada: '2026-12-01',
    activa: false,
    actualizado: T,
    dias: [{ id: `d-${id}`, nombre: 'Día 1', ejercicios: [{ id: `e-${id}`, nombre: 'Press', series: 3, reps: '10', descanso: '', indicaciones: '' }] }],
    ...extra,
  })
  const ficha = (rutinas: Rutina[], extra: Partial<Alumno> = {}): Alumno => ({ id: 'juan', nombre: 'Juan', notas: '', creado: 1, actualizado: T, rutinas, ...extra })
  /** Como al tocar algo en la app: se cambia una copia y se le pone la fecha. */
  const tocar = (a: Alumno, cuando: number, cambio: (x: Alumno) => void): Alumno => {
    const copia = structuredClone(a)
    cambio(copia)
    return sellarRutinas(a, { ...copia, actualizado: cuando }, cuando)
  }
  const usar = (id: string) => (a: Alumno) => a.rutinas.forEach((r) => (r.activa = r.id === id))
  const nombres = (a: Alumno) => a.rutinas.map((r) => `${r.nombre}${r.activa ? '*' : ''}`)

  const inicio = ficha([rutina('del-profe', { activa: true })], { notas: 'Rodilla' })
  const cargar = (id: string, extra: Partial<Rutina> = { delAlumno: true }) => (a: Alumno) => {
    usar(id)(a)
    const nueva = rutina(id, { activa: true, creada: '2026-12-20', ...extra })
    delete nueva.actualizado
    a.rutinas.unshift(nueva)
  }

  it('lleva fecha nueva solo lo que cambió, aunque el reloj atrase', () => {
    const dos = ficha([rutina('a', { activa: true }), rutina('b')])
    const editada = tocar(dos, T - 500, (a) => (a.rutinas[1].nombre = 'B nueva'))
    expect(editada.rutinas.map((r) => r.actualizado)).toEqual([T, T + 1])
    expect(editada.cuandoActiva).toBeUndefined()
    // Elegir otra no cambia las rutinas: solo cuál es la activa.
    const otra = tocar(dos, T + 9, usar('b'))
    expect(otra.rutinas.map((r) => r.actualizado)).toEqual([T, T])
    expect(otra.cuandoActiva).toBe(T + 9)
    expect(tocar(dos, T + 9, (a) => a.rutinas.pop()).rutinasBorradas).toEqual({ b: T + 9 })
  })

  it('el profe corrige la suya mientras el alumno carga otra: quedan las dos, en cualquier orden', () => {
    const delProfe = tocar(inicio, T + 10, (a) => {
      a.rutinas[0].nombre = 'corregida'
      a.notas = 'Rodilla y hombro'
    })
    const delAlumno = fusionarDelAlumno(inicio, tocar(inicio, T + 20, cargar('mia')))
    for (const junto of [fusionarAlumnos(delAlumno, delProfe), fusionarDelAlumno(delProfe, delAlumno)]) {
      expect(nombres(junto)).toEqual(['mia*', 'corregida'])
      expect(junto.notas).toBe('Rodilla y hombro')
    }
  })

  it('la activa es la última que se eligió', () => {
    const delAlumno = tocar(inicio, T + 10, cargar('mia'))
    const delProfe = tocar(inicio, T + 20, cargar('nueva-del-profe', {}))
    expect(nombres(fusionarAlumnos(delAlumno, delProfe)).filter((n) => n.endsWith('*'))).toEqual(['nueva-del-profe*'])
    expect(nombres(fusionarAlumnos(delProfe, delAlumno)).filter((n) => n.endsWith('*'))).toEqual(['nueva-del-profe*'])
  })

  it('una borrada no vuelve desde un teléfono que todavía la tenía, salvo que la hayan cambiado después', () => {
    const conMia = fusionarDelAlumno(inicio, tocar(inicio, T + 10, cargar('mia')))
    const borrada = tocar(conMia, T + 20, (a) => a.rutinas.shift())
    expect(nombres(fusionarAlumnos(borrada, conMia))).toEqual(['del-profe'])
    const cambiadaDespues = tocar(conMia, T + 30, (a) => (a.rutinas[0].nombre = 'mia 2'))
    expect(nombres(fusionarAlumnos(borrada, cambiadaDespues))).toEqual(['mia 2*', 'del-profe'])
  })

  it('del alumno no entran ni el nombre, ni las notas, ni una rutina que no cargó él, ni borrar la del profe', () => {
    const tramposo = tocar({ ...inicio, notas: '' }, T + 50, (a) => {
      a.nombre = 'Otro'
      a.rutinas[0].delAlumno = true
      a.rutinas.push(rutina('sin-marca'))
    })
    expect(mismoAlumno(fusionarDelAlumno(inicio, tramposo), inicio)).toBe(true)
    const borraLaDelProfe = tocar(inicio, T + 50, (a) => (a.rutinas = []))
    expect(nombres(fusionarDelAlumno(inicio, borraLaDelProfe))).toEqual(['del-profe*'])
  })

  /** Saca el ejercicio que había, agrega otro y suma un día: todo lo que se puede hacer adentro de una rutina. */
  const rearmar = (a: Alumno) => {
    const r = a.rutinas.find((x) => x.id === 'del-profe')!
    r.dias[0].ejercicios = [{ id: 'fondos', nombre: 'Fondos', series: 4, reps: '8', descanso: '', indicaciones: '' }]
    r.dias.push({ id: 'd2', nombre: 'Día 2', ejercicios: [] })
  }
  const adentro = (a: Alumno) => a.rutinas.find((r) => r.id === 'del-profe')?.dias.map((d) => [d.nombre, ...d.ejercicios.map((e) => e.nombre)])

  it('el alumno cambia la rutina del profe por dentro, y sigue siendo del profe', () => {
    const cambiada = fusionarDelAlumno(
      inicio,
      tocar(inicio, T + 10, (a) => {
        rearmar(a)
        a.rutinas[0].delAlumno = true
      }),
    )
    expect(adentro(cambiada)).toEqual([['Día 1', 'Fondos'], ['Día 2']])
    expect(cambiada.rutinas[0].delAlumno).toBeUndefined()
    // Y como sigue siendo del profe, no la puede borrar después.
    expect(nombres(fusionarDelAlumno(cambiada, tocar(cambiada, T + 20, (a) => (a.rutinas = []))))).toEqual(['del-profe*'])
  })

  it('si los dos cambian la misma sin haberse visto, queda la que se tocó último', () => {
    const delAlumno = tocar(inicio, T + 10, rearmar)
    const profeAntes = tocar(inicio, T + 5, (a) => (a.rutinas[0].nombre = 'corregida'))
    const profeDespues = tocar(inicio, T + 20, (a) => (a.rutinas[0].nombre = 'corregida'))
    expect(adentro(fusionarDelAlumno(profeAntes, delAlumno))).toEqual([['Día 1', 'Fondos'], ['Día 2']])
    expect(adentro(fusionarDelAlumno(profeDespues, delAlumno))).toEqual([['Día 1', 'Press']])
    expect(nombres(fusionarDelAlumno(profeDespues, delAlumno))).toEqual(['corregida*'])
  })

  it('la que borró el profe no vuelve aunque el alumno la haya cambiado después', () => {
    const borrada = tocar(inicio, T + 10, (a) => (a.rutinas = []))
    expect(nombres(fusionarDelAlumno(borrada, tocar(inicio, T + 20, rearmar)))).toEqual([])
  })

  it('el alumno vuelve a usar la del profe sin cambiarla', () => {
    const conMia = fusionarDelAlumno(inicio, tocar(inicio, T + 10, cargar('mia')))
    const vuelve = fusionarDelAlumno(conMia, tocar(conMia, T + 20, usar('del-profe')))
    expect(nombres(vuelve)).toEqual(['mia', 'del-profe*'])
    expect(vuelve.rutinas[1].actualizado).toBe(T)
  })
})
