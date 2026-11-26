import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Alumno, Registro } from '../../src/lib/tipos'
import { formatearLlave, sellarCambios, vaciarRegistro, type DispositivoConectado, type RespuestaAlta, type FilaAlumno, type FilaRegistro, type RespuestaInvitacion, type RespuestaSincronizar, type RespuestaVincular, type Yo } from '../../src/lib/protocolo'
import { Base, POR_PAGINA, VENCE_ALTA, VENCE_OTRO_DISPOSITIVO, type Sql, type Valor } from './base'
import { atender } from './http'
import { describirDispositivo } from './dispositivo'

class SqlPrueba implements Sql {
  private readonly db: Database
  constructor(db: Database) {
    this.db = db
  }
  filas<T>(consulta: string, ...valores: Valor[]): T[] {
    const st = this.db.prepare(consulta)
    try {
      st.bind(valores)
      const filas: T[] = []
      while (st.step()) filas.push(st.getAsObject() as T)
      return filas
    } finally {
      st.free()
    }
  }
  ejecutar(consulta: string, ...valores: Valor[]): void {
    this.db.run(consulta, valores)
  }
  transaccion<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
}

let SQL: SqlJsStatic
let base: Base
let reloj = 0
const HOY = '2026-11-25'

beforeAll(async () => {
  SQL = await initSqlJs()
})

beforeEach(() => {
  reloj = Date.UTC(2026, 10, 25, 12)
  base = new Base(new SqlPrueba(new SQL.Database()), () => reloj)
  base.migrar()
})

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
let llave = ''

async function pedir<T>(ruta: string, cuerpo: unknown, ua = IPHONE): Promise<{ estado: number; datos: T }> {
  const r = await atender(base, new Request(`https://api.prueba${ruta}`, { method: 'POST', body: JSON.stringify(cuerpo), headers: { 'User-Agent': ua } }))
  return { estado: r.status, datos: (await r.json()) as T }
}

async function ok<T>(ruta: string, cuerpo: unknown, ua?: string): Promise<T> {
  const r = await pedir<T>(ruta, cuerpo, ua)
  if (r.estado !== 200) throw new Error(`${ruta}: ${r.estado} ${JSON.stringify(r.datos)}`)
  return r.datos
}

/** Un teléfono o una PC: su token y hasta dónde bajó. */
class Dispositivo {
  token = ''
  desde = 0
  yo: Yo | null = null

  static async conCodigo(codigo: string, ua?: string): Promise<Dispositivo> {
    const d = new Dispositivo()
    const r = await ok<RespuestaVincular>('/vincular', { codigo }, ua)
    d.token = r.token
    d.yo = r.yo
    return d
  }

  async sinc(alumnos: FilaAlumno[] = [], registros: FilaRegistro[] = []): Promise<RespuestaSincronizar> {
    const r = await ok<RespuestaSincronizar>('/sincronizar', { token: this.token, desde: this.desde, alumnos, registros })
    this.desde = r.hasta
    return r
  }

  /** Baja todo lo pendiente, página por página. */
  async todo(): Promise<{ alumnos: FilaAlumno[]; registros: FilaRegistro[] }> {
    const alumnos: FilaAlumno[] = []
    const registros: FilaRegistro[] = []
    for (;;) {
      const r = await this.sinc()
      alumnos.push(...r.alumnos)
      registros.push(...r.registros)
      if (!r.mas) return { alumnos, registros }
    }
  }

  async codigo(alumnoId?: string, nuevo?: boolean): Promise<string> {
    return (await ok<RespuestaInvitacion>('/invitaciones', { token: this.token, alumnoId, nuevo })).codigo
  }
}

async function profe(): Promise<Dispositivo> {
  const alta = await ok<RespuestaAlta>('/alta', {})
  llave = alta.llave
  return Dispositivo.conCodigo(alta.codigo)
}

function alumno(id: string, nombre: string): Alumno {
  return {
    id,
    nombre,
    notas: '',
    creado: 1,
    actualizado: reloj,
    rutinas: [
      {
        id: `rut-${id}`,
        nombre: 'Rutina',
        creada: '2026-11-01',
        activa: true,
        dias: [{ id: `dia-${id}`, nombre: 'Día 1', ejercicios: [{ id: `ej-${id}`, nombre: 'Press', series: 3, reps: '10', descanso: '', indicaciones: '' }] }],
      },
    ],
  }
}

function filaAlumno(a: Alumno, v?: number): FilaAlumno {
  return { id: a.id, v, actualizado: a.actualizado, baja: null, alumno: a }
}

function registro(alumnoId: string, pesos: (number | null)[], actualizado = reloj, fecha = HOY): Registro {
  return { id: `reg-${alumnoId}-${fecha}-${actualizado}`, alumnoId, ejercicioId: `ej-${alumnoId}`, clave: 'press', nombre: 'Press', fecha, pesos, nota: '', actualizado }
}

function filaRegistro(r: Registro): FilaRegistro {
  return { alumnoId: r.alumnoId, ejercicioId: r.ejercicioId, fecha: r.fecha, actualizado: r.actualizado, baja: null, registro: r }
}

/** Lo que hace la app al guardar: las series que cambian llevan la hora del cambio. */
function editar(r: Registro, pesos: (number | null)[], cuando: number): Registro {
  return { ...r, pesos, ...sellarCambios(r, pesos, r.nota, cuando), actualizado: cuando }
}

describe('entrar', () => {
  it('el primer link del profe sale una sola vez', async () => {
    const primero = await pedir<RespuestaInvitacion>('/alta', {})
    expect(primero.estado).toBe(200)
    expect(primero.datos.codigo).toMatch(/^[A-HJ-NP-Z2-9]{10}$/)
    expect((await pedir('/alta', {})).estado).toBe(403)
  })

  it('el link del profe vence a la semana', async () => {
    const { codigo } = await ok<RespuestaInvitacion>('/alta', {})
    reloj += VENCE_ALTA + 1
    expect((await pedir('/vincular', { codigo })).estado).toBe(404)
  })

  it('acepta el código con guión y en minúsculas', async () => {
    const { codigo } = await ok<RespuestaInvitacion>('/alta', {})
    const r = await ok<RespuestaVincular>('/vincular', { codigo: `${codigo.slice(0, 5)}-${codigo.slice(5)}`.toLowerCase() })
    expect(r.yo).toEqual({ rol: 'profe', alumnoId: null, nombre: 'Profe' })
  })

  it('sin token o con uno inventado no entra', async () => {
    await profe()
    expect((await pedir('/sincronizar', { desde: 0 })).estado).toBe(401)
    expect((await pedir('/sincronizar', { token: 'inventado', desde: 0 })).estado).toBe(401)
  })

  it('el código para la PC da el mismo acceso y vence en una hora', async () => {
    const tel = await profe()
    const codigo = await tel.codigo()
    const pc = await Dispositivo.conCodigo(codigo)
    expect(pc.yo?.rol).toBe('profe')
    reloj += VENCE_OTRO_DISPOSITIVO + 1
    expect((await pedir('/vincular', { codigo })).estado).toBe(404)
    // La PC ya conectada sigue andando.
    expect((await pc.sinc()).yo.rol).toBe('profe')
  })

  it('desconectar un dispositivo no corta los otros', async () => {
    const tel = await profe()
    const pc = await Dispositivo.conCodigo(await tel.codigo())
    await ok('/salir', { token: pc.token })
    expect((await pedir('/sincronizar', { token: pc.token, desde: 0 })).estado).toBe(401)
    expect((await tel.sinc()).yo.rol).toBe('profe')
  })
})

describe('profe', () => {
  it('lo que sube el teléfono lo baja la PC, y después solo lo nuevo', async () => {
    const tel = await profe()
    const pc = await Dispositivo.conCodigo(await tel.codigo())
    await tel.sinc([filaAlumno(alumno('juan', 'Juan'))], [filaRegistro(registro('juan', [40, 42, null]))])

    const r = await pc.sinc()
    expect(r.alumnos.map((a) => a.alumno?.nombre)).toEqual(['Juan'])
    expect(r.registros.map((f) => f.registro?.pesos)).toEqual([[40, 42]])
    expect(r.alumnos[0].v).toBeGreaterThan(0)

    const otra = await pc.sinc()
    expect(otra.alumnos).toHaveLength(0)
    expect(otra.registros).toHaveLength(0)
  })

  it('baja de a páginas', async () => {
    const tel = await profe()
    const juan = alumno('juan', 'Juan')
    const registros = Array.from({ length: POR_PAGINA + 10 }, (_, i) => filaRegistro({ ...registro('juan', [i]), fecha: `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}` }))
    await tel.sinc([filaAlumno(juan)], registros)

    const pc = await Dispositivo.conCodigo(await tel.codigo())
    const primera = await pc.sinc()
    expect(primera.mas).toBe(true)
    expect(primera.alumnos.length + primera.registros.length).toBe(POR_PAGINA)
    const segunda = await pc.sinc()
    expect(segunda.mas).toBe(false)
    expect(primera.registros.length + segunda.registros.length).toBe(POR_PAGINA + 10)
  })

  it('un cambio hecho sobre una versión vieja pierde contra uno más nuevo', async () => {
    const tel = await profe()
    const pc = await Dispositivo.conCodigo(await tel.codigo())
    const juan = alumno('juan', 'Juan')
    const v1 = (await tel.sinc([filaAlumno(juan)])).alumnos[0].v
    await pc.sinc()

    // Los dos lo editan sin señal: el teléfono más tarde que la PC, pero la PC sube después.
    await tel.sinc([filaAlumno({ ...juan, nombre: 'Juan Pérez', actualizado: reloj + 20 }, v1)])
    await pc.sinc([filaAlumno({ ...juan, nombre: 'Juancito', actualizado: reloj + 10 }, v1)])

    const otro = await Dispositivo.conCodigo(await tel.codigo())
    expect((await otro.sinc()).alumnos[0].alumno?.nombre).toBe('Juan Pérez')
  })

  it('borrar un alumno se lleva lo anotado y lo desconecta', async () => {
    const tel = await profe()
    const juan = alumno('juan', 'Juan')
    const v = (await tel.sinc([filaAlumno(juan)], [filaRegistro(registro('juan', [40]))])).alumnos[0].v
    const link = await tel.codigo('juan')
    const telJuan = await Dispositivo.conCodigo(link)

    reloj += 1000
    await tel.sinc([{ id: 'juan', v, actualizado: reloj, baja: reloj, alumno: null }])

    const pc = await Dispositivo.conCodigo(await tel.codigo())
    const { alumnos, registros } = await pc.todo()
    expect(alumnos[0].baja).toBe(reloj)
    expect(registros[0].baja).toBe(reloj)
    expect(registros[0].registro?.pesos).toEqual([])
    expect((await pedir('/sincronizar', { token: telJuan.token, desde: 0 })).estado).toBe(401)
    expect((await pedir('/vincular', { codigo: link })).estado).toBe(404)
  })
})

describe('alumno', () => {
  async function gimnasio() {
    const tel = await profe()
    const subida = await tel.sinc(
      [filaAlumno(alumno('juan', 'Juan')), filaAlumno(alumno('ana', 'Ana'))],
      [filaRegistro(registro('juan', [40, 42])), filaRegistro(registro('ana', [20, 22]))],
    )
    const juan = await Dispositivo.conCodigo(await tel.codigo('juan'))
    const deJuan = subida.registros.find((r) => r.alumnoId === 'juan')!.registro!
    return { tel, juan, deJuan }
  }

  it('ve solo lo suyo', async () => {
    const { juan } = await gimnasio()
    expect(juan.yo).toEqual({ rol: 'alumno', alumnoId: 'juan', nombre: 'Juan' })
    const { alumnos, registros } = await juan.todo()
    expect(alumnos.map((a) => a.id)).toEqual(['juan'])
    expect(registros.map((r) => r.alumnoId)).toEqual(['juan'])
  })

  it('las notas del profe sobre el alumno no le llegan al alumno', async () => {
    const tel = await profe()
    await tel.sinc([filaAlumno({ ...alumno('juan', 'Juan'), notas: 'Rodilla operada, ojo con sentadilla' })])
    const juan = await Dispositivo.conCodigo(await tel.codigo('juan'))
    expect((await juan.todo()).alumnos[0].alumno?.notas).toBe('')
    const pc = await Dispositivo.conCodigo(await tel.codigo())
    expect((await pc.todo()).alumnos[0].alumno?.notas).toBe('Rodilla operada, ojo con sentadilla')
  })

  it('el link es siempre el mismo hasta que el profe pide uno nuevo', async () => {
    const { tel } = await gimnasio()
    const link = await tel.codigo('juan')
    expect(await tel.codigo('juan')).toBe(link)
    const nuevo = await tel.codigo('juan', true)
    expect(nuevo).not.toBe(link)
    expect((await pedir('/vincular', { codigo: link })).estado).toBe(404)
    expect((await Dispositivo.conCodigo(nuevo)).yo?.alumnoId).toBe('juan')
  })

  it('el alumno no saca links de otros', async () => {
    const { juan } = await gimnasio()
    expect((await pedir('/invitaciones', { token: juan.token, alumnoId: 'ana' })).estado).toBe(403)
  })

  it('puede entrar desde su PC con un código que vence', async () => {
    const { juan } = await gimnasio()
    const pc = await Dispositivo.conCodigo(await juan.codigo())
    expect(pc.yo).toEqual({ rol: 'alumno', alumnoId: 'juan', nombre: 'Juan' })
    expect((await pc.todo()).alumnos.map((a) => a.id)).toEqual(['juan'])
  })

  it('lo que anota el alumno lo ve el profe', async () => {
    const { tel, juan } = await gimnasio()
    await tel.todo()
    await juan.sinc([], [filaRegistro(registro('juan', [50, 52], reloj + 5, '2026-11-26'))])
    const r = await tel.sinc()
    expect(r.registros.map((f) => [f.fecha, f.registro?.pesos])).toEqual([['2026-11-26', [50, 52]]])
  })

  it('no puede cambiar la rutina: se le devuelve la del servidor', async () => {
    const { juan } = await gimnasio()
    const { alumnos } = await juan.todo()
    const cambiado = { ...alumno('juan', 'Juan'), nombre: 'Hackeado', actualizado: reloj + 99 }
    const r = await juan.sinc([filaAlumno(cambiado, alumnos[0].v)])
    expect(r.alumnos.map((a) => a.alumno?.nombre)).toEqual(['Juan'])
  })

  it('no puede anotar en otro alumno', async () => {
    const { tel, juan } = await gimnasio()
    await tel.todo()
    await juan.sinc([], [filaRegistro(registro('ana', [99], reloj + 5, '2026-11-27'))])
    expect((await tel.sinc()).registros).toHaveLength(0)
  })

  it('el profe y el alumno anotan el mismo ejercicio sin señal: se juntan las series', async () => {
    const { tel, juan, deJuan } = await gimnasio()
    expect((await juan.todo()).registros[0].registro).toEqual(deJuan)

    // Los dos parten de [40, 42]. El profe corrige la serie 2 y anota la 3; el alumno anota la 3 y la 4.
    await tel.sinc([], [filaRegistro(editar(deJuan, [40, 45, 47], reloj + 10))])
    const delAlumno = await juan.sinc([], [filaRegistro(editar(deJuan, [40, 42, 48, 50], reloj + 20))])

    // Serie 2: solo la tocó el profe. Serie 3: la tocaron los dos, gana la última. Serie 4: solo el alumno.
    expect(delAlumno.registros[0].registro!.pesos).toEqual([40, 45, 48, 50])
    expect((await tel.sinc()).registros[0].registro!.pesos).toEqual([40, 45, 48, 50])
  })

  it('da lo mismo quién sincroniza primero', async () => {
    const { tel, juan, deJuan } = await gimnasio()
    await juan.todo()
    await juan.sinc([], [filaRegistro(editar(deJuan, [40, 42, 48, 50], reloj + 20))])
    const delProfe = await tel.sinc([], [filaRegistro(editar(deJuan, [40, 45, 47], reloj + 10))])
    expect(delProfe.registros.at(-1)!.registro!.pesos).toEqual([40, 45, 48, 50])
  })

  it('borrar una serie la borra también en el otro teléfono', async () => {
    const { tel, juan, deJuan } = await gimnasio()
    await juan.todo()
    await juan.sinc([], [filaRegistro(editar(deJuan, [40, null], reloj + 5))])
    expect((await tel.sinc()).registros[0].registro!.pesos).toEqual([40])
  })

  it('si el profe borra lo anotado y el alumno sin señal anotó después, queda lo del alumno', async () => {
    const { tel, juan, deJuan } = await gimnasio()
    await juan.todo()
    // El alumno anota la serie 3 y después cambia la 1; en el medio el profe borra todo.
    const enElTelefonoDelAlumno = editar(editar(deJuan, [40, 42, 44], reloj + 5), [41, 42, 44], reloj + 20)
    const borrado = await tel.sinc([], [{ alumnoId: 'juan', ejercicioId: 'ej-juan', fecha: HOY, actualizado: reloj + 10, baja: reloj + 10, registro: vaciarRegistro(deJuan, reloj + 10) }])
    expect(borrado.registros[0].baja).toBe(reloj + 10)

    const r = await juan.sinc([], [filaRegistro(enElTelefonoDelAlumno)])
    // La 1 se cambió después del borrado; la 2 era de antes; la 3 el profe nunca la vio.
    expect(r.registros.at(-1)!.registro!.pesos).toEqual([41, null, 44])
    expect(r.registros.at(-1)!.baja).toBeNull()
  })

  it('el mismo envío dos veces (se cortó la respuesta) no cambia nada', async () => {
    const { tel, juan, deJuan } = await gimnasio()
    await tel.todo()
    const fila = filaRegistro(editar(deJuan, [40, 44], reloj + 5))
    await juan.sinc([], [fila])
    juan.desde = 0
    await juan.sinc([], [fila])
    const r = await tel.sinc()
    expect(r.registros).toHaveLength(1)
    expect(r.registros[0].registro!.pesos).toEqual([40, 44])
  })
})

describe('dispositivos conectados', () => {
  async function conTodos() {
    const tel = await profe()
    await tel.sinc([filaAlumno(alumno('juan', 'Juan')), filaAlumno(alumno('ana', 'Ana'))])
    const pc = await Dispositivo.conCodigo(await tel.codigo(), WINDOWS)
    const juan = await Dispositivo.conCodigo(await tel.codigo('juan'), ANDROID)
    const ana = await Dispositivo.conCodigo(await tel.codigo('ana'))
    return { tel, pc, juan, ana }
  }

  const lista = (token: string) => ok<DispositivoConectado[]>('/dispositivos', { token })

  it('el profe ve los suyos y los de cada alumno; el alumno, solo los suyos', async () => {
    const { tel, juan } = await conTodos()
    const delProfe = (await lista(tel.token)).map((d) => `${d.rol}|${d.alumno ?? ''}|${d.descripcion}|${d.esEste ? 'este' : ''}`)
    expect(delProfe.sort()).toEqual(['alumno|Ana|iPhone · Safari|', 'alumno|Juan|Android · Chrome|', 'profe||Windows · Chrome|', 'profe||iPhone · Safari|este'])
    expect((await lista(juan.token)).map((d) => [d.descripcion, d.esEste])).toEqual([['Android · Chrome', true]])
  })

  it('el profe desconecta el teléfono perdido de un alumno y ese teléfono se entera', async () => {
    const { tel, juan } = await conTodos()
    const id = (await lista(tel.token)).find((d) => d.alumnoId === 'juan')!.id
    await ok('/dispositivos/desconectar', { token: tel.token, id })
    const r = await pedir<{ motivo?: string }>('/sincronizar', { token: juan.token, desde: 0 })
    expect(r.estado).toBe(401)
    expect(r.datos.motivo).toBe('desconectado')
    expect((await lista(tel.token)).some((d) => d.alumnoId === 'juan')).toBe(false)
  })

  it('un dispositivo que el servidor no conoce no es lo mismo que uno desconectado', async () => {
    await profe()
    expect((await pedir<{ motivo?: string }>('/sincronizar', { token: 'otro', desde: 0 })).datos.motivo).toBe('desconocido')
  })

  it('el alumno puede desconectar los suyos pero no los de otros', async () => {
    const { tel, juan } = await conTodos()
    const otroDeJuan = await Dispositivo.conCodigo(await juan.codigo(), WINDOWS)
    const todos = await lista(tel.token)
    const delProfe = todos.find((d) => d.rol === 'profe')!.id
    const deAna = todos.find((d) => d.alumnoId === 'ana')!.id
    expect((await pedir('/dispositivos/desconectar', { token: juan.token, id: delProfe })).estado).toBe(404)
    expect((await pedir('/dispositivos/desconectar', { token: juan.token, id: deAna })).estado).toBe(404)
    const suPc = (await lista(juan.token)).find((d) => !d.esEste)!.id
    await ok('/dispositivos/desconectar', { token: juan.token, id: suPc })
    expect((await pedir('/sincronizar', { token: otroDeJuan.token, desde: 0 })).estado).toBe(401)
  })
})

describe('recuperar al profe', () => {
  it('con la llave sale un link nuevo de profe, y el teléfono perdido se desconecta desde el nuevo', async () => {
    const perdido = await profe()
    const { codigo } = await ok<RespuestaInvitacion>('/recuperar', { llave: formatearLlave(llave).toLowerCase() })
    const nuevo = await Dispositivo.conCodigo(codigo, ANDROID)
    expect(nuevo.yo?.rol).toBe('profe')
    const id = (await ok<DispositivoConectado[]>('/dispositivos', { token: nuevo.token })).find((d) => !d.esEste)!.id
    await ok('/dispositivos/desconectar', { token: nuevo.token, id })
    expect((await pedir('/sincronizar', { token: perdido.token, desde: 0 })).estado).toBe(401)
  })

  it('sin la llave correcta no sale nada', async () => {
    await profe()
    expect((await pedir('/recuperar', { llave: 'ABCD-EFGH' })).estado).toBe(403)
    expect((await pedir('/recuperar', {})).estado).toBe(403)
  })

  it('la llave se entrega una sola vez, al crear el espacio', async () => {
    await profe()
    expect(llave).toMatch(/^[A-HJ-NP-Z2-9]{24}$/)
    expect((await pedir('/alta', {})).estado).toBe(403)
  })
})

describe('describirDispositivo', () => {
  it('reconoce los teléfonos y navegadores comunes', () => {
    expect(describirDispositivo(IPHONE)).toBe('iPhone · Safari')
    expect(describirDispositivo(ANDROID)).toBe('Android · Chrome')
    expect(describirDispositivo(WINDOWS)).toBe('Windows · Chrome')
    expect(describirDispositivo('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36')).toBe('Android · Samsung Internet')
    expect(describirDispositivo('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')).toBe('Mac · Safari')
    expect(describirDispositivo('')).toBe('Otro')
  })
})
