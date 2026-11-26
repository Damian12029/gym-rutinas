import { useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, escribirMeta, leerMeta, type Pendiente } from './db'
import type { Alumno, Registro } from './tipos'
import {
  estaVacio,
  fusionarRegistros,
  normalizarCodigo,
  type DispositivoConectado,
  type FilaAlumno,
  type FilaRegistro,
  type MotivoRechazo,
  type RespuestaInvitacion,
  type Rol,
  type RespuestaSincronizar,
  type RespuestaVincular,
  type Yo,
} from './protocolo'
import { hoy, uid } from './util'

// La app sigue guardando todo en el dispositivo y anda sin internet. Cada cambio queda en
// `pendientes`; al sincronizar se sube eso y se baja solo lo que cambió desde la última vez.

/** Dirección del servidor. Sin ella la app anda como siempre, solo en este dispositivo. */
export const API = ((import.meta.env.VITE_API as string | undefined) ?? '').replace(/\/+$/, '')

const META_TOKEN = 'sinc.token'
const META_YO = 'sinc.yo'
const META_DESDE = 'sinc.desde'
const META_ULTIMA = 'sinc.ultima'
const META_CON_DATOS = 'sinc.conDatos'
const META_CONSUMO = 'sinc.consumo'
/** Lo desconectaron desde otro dispositivo y se borró lo guardado: para avisarle al abrir. */
const META_DESCONECTADO = 'sinc.desconectado'

const LOTE = 200
/** Mientras la app está abierta, cada cuánto se fija si el otro cargó algo. */
const CADA = 2 * 60_000
/** Al volver a la app, no pregunta de nuevo si recién sincronizó. */
const MINIMO_AL_VOLVER = 60_000
/** Después de anotar, espera un poco: varias series seguidas viajan juntas. */
const ESPERA_TRAS_CAMBIO = 4_000
/** Cabeceras y cifrado de cada pedido, aproximado, para la cuenta de datos usados. */
const BYTES_POR_PEDIDO = 900

export type ConDatos = 'auto' | 'manual'

// ---------- Pendientes ----------

const claveAlumno = (id: string) => `a:${id}`
const claveRegistro = (ejercicioId: string, fecha: string) => `r:${ejercicioId}|${fecha}`

/** Dentro de una transacción que incluya `db.pendientes`. */
export async function anotarAlumno(id: string): Promise<void> {
  await db.pendientes.put({ clave: claveAlumno(id), marca: uid(), alumnoId: id })
  pedirSincronizacion()
}

/** Lo anotado del alumno lo borra el servidor junto con él: nada de eso falta subir. */
export async function anotarBajaAlumno(alumno: Alumno, cuando: number): Promise<void> {
  await db.pendientes.filter((p) => p.alumnoId === alumno.id).delete()
  await db.pendientes.put({ clave: claveAlumno(alumno.id), marca: uid(), alumnoId: alumno.id, baja: cuando, v: alumno.v })
  pedirSincronizacion()
}

export async function anotarRegistro(r: Pick<Registro, 'alumnoId' | 'ejercicioId' | 'fecha'>): Promise<void> {
  await db.pendientes.put({ clave: claveRegistro(r.ejercicioId, r.fecha), marca: uid(), alumnoId: r.alumnoId, ejercicioId: r.ejercicioId, fecha: r.fecha })
  pedirSincronizacion()
}

/** `vacio`: el registro sin pesos ni nota, con la fecha de cada serie borrada. */
export async function anotarBajaRegistro(vacio: Registro): Promise<void> {
  await db.pendientes.put({
    clave: claveRegistro(vacio.ejercicioId, vacio.fecha),
    marca: uid(),
    alumnoId: vacio.alumnoId,
    ejercicioId: vacio.ejercicioId,
    fecha: vacio.fecha,
    baja: vacio.actualizado,
    registro: vacio,
  })
  pedirSincronizacion()
}

// ---------- Pedidos al servidor ----------

export class SinConexion extends Error {}

export class ErrorServidor extends Error {
  readonly estado: number
  readonly motivo: MotivoRechazo | undefined
  constructor(estado: number, mensaje: string, motivo?: MotivoRechazo) {
    super(mensaje)
    this.estado = estado
    this.motivo = motivo
  }
}

/** Para mostrarle al usuario por qué no anduvo. */
export function mensajeDeError(e: unknown): string {
  if (e instanceof SinConexion) return 'Sin conexión. Probá de nuevo cuando tengas internet.'
  return e instanceof Error ? e.message : String(e)
}

async function enviar<T>(ruta: string, cuerpo: object): Promise<T> {
  if (!API) throw new Error('Falta configurar el servidor')
  const texto = JSON.stringify(cuerpo)
  const control = new AbortController()
  const corte = setTimeout(() => control.abort(), 30_000)
  let respuesta: Response
  try {
    // Texto plano y sin cabeceras propias: el navegador no manda antes la consulta de permisos.
    respuesta = await fetch(API + ruta, { method: 'POST', body: texto, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, signal: control.signal })
  } catch {
    throw new SinConexion('Sin conexión')
  } finally {
    clearTimeout(corte)
  }
  const recibido = await respuesta.text()
  void sumarConsumo(new Blob([texto]).size + new Blob([recibido]).size + BYTES_POR_PEDIDO)
  let datos: unknown
  try {
    datos = JSON.parse(recibido)
  } catch {
    throw new ErrorServidor(respuesta.status, 'El servidor respondió algo que no se entiende')
  }
  if (!respuesta.ok) {
    const { error, motivo } = (datos ?? {}) as { error?: unknown; motivo?: MotivoRechazo }
    throw new ErrorServidor(respuesta.status, typeof error === 'string' ? error : `Error ${respuesta.status}`, motivo)
  }
  return datos as T
}

async function sumarConsumo(bytes: number): Promise<void> {
  const mes = hoy().slice(0, 7)
  let consumo = { mes, bytes: 0 }
  try {
    const previo = JSON.parse((await leerMeta(META_CONSUMO)) ?? 'null') as typeof consumo | null
    if (previo?.mes === mes && Number.isFinite(previo.bytes)) consumo = previo
  } catch {
    // Dato roto: se empieza la cuenta de nuevo.
  }
  consumo.bytes += bytes
  await escribirMeta(META_CONSUMO, JSON.stringify(consumo))
}

// ---------- Conectar este dispositivo ----------

/** Para mostrar "Vas a entrar como Juan" antes de conectar. */
export async function verCodigo(codigo: string): Promise<Yo> {
  return (await enviar<{ yo: Yo }>('/invitacion', { codigo: normalizarCodigo(codigo) })).yo
}

/**
 * El profe sube todo lo que ya tenía en este dispositivo. El alumno ve solo lo suyo: lo
 * que hubiera antes en el dispositivo se reemplaza por lo que baja del servidor.
 */
export async function conectar(codigo: string): Promise<Yo> {
  const r = await enviar<RespuestaVincular>('/vincular', { codigo: normalizarCodigo(codigo) })
  await db.transaction('rw', [db.alumnos, db.registros, db.pendientes, db.sala, db.meta], async () => {
    await db.pendientes.clear()
    if (r.yo.rol === 'alumno') {
      await Promise.all([db.alumnos.clear(), db.registros.clear(), db.sala.clear()])
    } else {
      const alumnos = await db.alumnos.toArray()
      const registros = await db.registros.toArray()
      // Las versiones de un servidor anterior no sirven en este.
      await db.alumnos.bulkPut(
        alumnos.map((a) => {
          const copia = { ...a }
          delete copia.v
          return copia
        }),
      )
      const pendientes: Pendiente[] = [
        ...alumnos.map((a) => ({ clave: claveAlumno(a.id), marca: uid(), alumnoId: a.id })),
        ...registros.map((x) => ({ clave: claveRegistro(x.ejercicioId, x.fecha), marca: uid(), alumnoId: x.alumnoId, ejercicioId: x.ejercicioId, fecha: x.fecha })),
      ]
      await db.pendientes.bulkPut(pendientes)
    }
    await escribirMeta(META_TOKEN, r.token)
    await escribirMeta(META_YO, JSON.stringify(r.yo))
    await escribirMeta(META_DESDE, '0')
    await db.meta.bulkDelete([META_ULTIMA, META_DESCONECTADO])
  })
  cambiarEstado({ problema: null, mensaje: '' })
  void sincronizarAhora({ aMano: true }).catch(() => {})
  return r.yo
}

/** Deja de sincronizar. Al alumno se le borra lo suyo de este dispositivo (lo tiene el servidor). */
export async function desconectar(): Promise<void> {
  const token = await leerMeta(META_TOKEN)
  const yo = await leerYo()
  // Sin señal el acceso queda vivo en el servidor, pero este dispositivo ya no lo tiene.
  if (token) await enviar('/salir', { token }).catch(() => {})
  await db.transaction('rw', [db.alumnos, db.registros, db.pendientes, db.sala, db.meta], async () => {
    await db.meta.bulkDelete([META_TOKEN, META_YO, META_DESDE, META_ULTIMA])
    await db.pendientes.clear()
    if (yo?.rol === 'alumno') await Promise.all([db.alumnos.clear(), db.registros.clear(), db.sala.clear()])
  })
  cambiarEstado({ problema: null, mensaje: '' })
}

/**
 * Lo desconectaron desde otro dispositivo (p. ej. un teléfono perdido): se borra lo guardado
 * acá. Solo con ese motivo; si el servidor no lo conoce, los datos quedan (pueden ser la copia).
 */
async function olvidarEsteDispositivo(): Promise<void> {
  const yo = await leerYo()
  await db.transaction('rw', [db.alumnos, db.registros, db.pendientes, db.sala, db.meta], async () => {
    await Promise.all([db.alumnos.clear(), db.registros.clear(), db.pendientes.clear(), db.sala.clear()])
    await db.meta.bulkDelete([META_TOKEN, META_YO, META_DESDE, META_ULTIMA])
    await escribirMeta(META_DESCONECTADO, JSON.stringify({ cuando: Date.now(), rol: yo?.rol ?? 'profe' }))
  })
}

export async function olvidarAvisoDesconectado(): Promise<void> {
  await db.meta.delete(META_DESCONECTADO)
}

export async function listarDispositivos(): Promise<DispositivoConectado[]> {
  const token = await leerMeta(META_TOKEN)
  if (!token) throw new Error('Este dispositivo no está conectado')
  return enviar<DispositivoConectado[]>('/dispositivos', { token })
}

export async function desconectarDispositivo(id: number): Promise<void> {
  const token = await leerMeta(META_TOKEN)
  if (!token) throw new Error('Este dispositivo no está conectado')
  await enviar('/dispositivos/desconectar', { token, id })
}

/** Con la llave de recuperación (la tiene solo el administrador), un link nuevo de profe. */
export async function recuperarProfe(llave: string): Promise<RespuestaInvitacion> {
  return enviar<RespuestaInvitacion>('/recuperar', { llave: normalizarCodigo(llave) })
}

/** Código para entrar desde otro dispositivo (sin alumno) o el link de un alumno (lo pide el profe). */
export async function pedirCodigo(pedido: { alumnoId?: string; nuevo?: boolean } = {}): Promise<RespuestaInvitacion> {
  const token = await leerMeta(META_TOKEN)
  if (!token) throw new Error('Este dispositivo no está conectado')
  // El alumno recién creado tiene que estar en el servidor antes de pedir su link.
  if (pedido.alumnoId && (await db.pendientes.get(claveAlumno(pedido.alumnoId)))) await sincronizarAhora({ aMano: true })
  return enviar<RespuestaInvitacion>('/invitaciones', { token, ...pedido })
}

export function linkDeCodigo(codigo: string): string {
  return `${location.href.split('#')[0]}#/vincular/${codigo}`
}

async function leerYo(): Promise<Yo | null> {
  const crudo = await leerMeta(META_YO)
  if (!crudo) return null
  try {
    return JSON.parse(crudo) as Yo
  } catch {
    return null
  }
}

// ---------- Sincronizar ----------

async function armarEnvio(lote: Pendiente[]): Promise<{ alumnos: FilaAlumno[]; registros: FilaRegistro[] }> {
  const alumnos: FilaAlumno[] = []
  const registros: FilaRegistro[] = []
  await db.transaction('r', db.alumnos, db.registros, async () => {
    for (const p of lote) {
      if (p.clave.startsWith('a:')) {
        const a = await db.alumnos.get(p.alumnoId)
        if (a) {
          const alumno = { ...a }
          delete alumno.v
          alumnos.push({ id: a.id, v: a.v, actualizado: a.actualizado, baja: null, alumno })
        } else if (p.baja != null) {
          alumnos.push({ id: p.alumnoId, v: p.v, actualizado: p.baja, baja: p.baja, alumno: null })
        }
      } else if (p.ejercicioId && p.fecha) {
        const r = await db.registros.where('[ejercicioId+fecha]').equals([p.ejercicioId, p.fecha]).first()
        if (r) registros.push({ alumnoId: r.alumnoId, ejercicioId: r.ejercicioId, fecha: r.fecha, actualizado: r.actualizado, baja: null, registro: r })
        else if (p.baja != null && p.registro) {
          registros.push({ alumnoId: p.alumnoId, ejercicioId: p.ejercicioId, fecha: p.fecha, actualizado: p.baja, baja: p.baja, registro: p.registro })
        }
      }
    }
  })
  return { alumnos, registros }
}

async function borrarAlumnoLocal(id: string): Promise<void> {
  await db.alumnos.delete(id)
  await db.registros.where('alumnoId').equals(id).delete()
  await db.sala.delete(id)
  await db.pendientes.filter((p) => p.alumnoId === id).delete()
}

async function aplicarAlumno(f: FilaAlumno): Promise<void> {
  const clave = claveAlumno(f.id)
  const pendiente = await db.pendientes.get(clave)
  const local = await db.alumnos.get(f.id)
  // Se cambió acá mientras viajaba y es más nuevo: queda, y se sube sobre esta versión.
  if (pendiente && local && local.actualizado > f.actualizado) {
    await db.alumnos.update(f.id, { v: f.v })
    return
  }
  if (pendiente && !local && pendiente.baja != null && pendiente.baja > f.actualizado) {
    await db.pendientes.update(clave, { v: f.v })
    return
  }
  if (pendiente) await db.pendientes.delete(clave)
  if (f.baja != null || !f.alumno) await borrarAlumnoLocal(f.id)
  else await db.alumnos.put({ ...f.alumno, v: f.v })
}

async function aplicarRegistro(f: FilaRegistro): Promise<void> {
  const clave = claveRegistro(f.ejercicioId, f.fecha)
  const pendiente = await db.pendientes.get(clave)
  const local = await db.registros.where('[ejercicioId+fecha]').equals([f.ejercicioId, f.fecha]).first()
  const mio = local ?? pendiente?.registro
  if (pendiente && mio && f.registro) {
    // Hay algo de acá sin subir: se juntan las dos versiones serie por serie y el resultado se sube.
    const junto = fusionarRegistros(f.registro, mio)
    if (local) await db.registros.delete(local.id)
    if (estaVacio(junto)) {
      await db.pendientes.update(clave, { baja: junto.actualizado, registro: junto })
    } else {
      await db.registros.put(junto)
      await db.pendientes.update(clave, { baja: undefined, registro: undefined })
    }
    return
  }
  if (pendiente) await db.pendientes.delete(clave)
  if (local && (f.baja != null || !f.registro || local.id !== f.registro.id)) await db.registros.delete(local.id)
  if (f.baja == null && f.registro) await db.registros.put(f.registro)
}

async function aplicarRespuesta(res: RespuestaSincronizar, lote: Pendiente[]): Promise<void> {
  await db.transaction('rw', [db.alumnos, db.registros, db.pendientes, db.sala, db.meta], async () => {
    // Lo que se subió y no se volvió a tocar mientras viajaba ya no está pendiente.
    for (const p of lote) {
      const actual = await db.pendientes.get(p.clave)
      if (actual && actual.marca === p.marca) await db.pendientes.delete(p.clave)
    }
    for (const f of res.alumnos) await aplicarAlumno(f)
    for (const f of res.registros) await aplicarRegistro(f)
    await escribirMeta(META_DESDE, String(res.hasta))
    await escribirMeta(META_YO, JSON.stringify(res.yo))
    await escribirMeta(META_ULTIMA, String(Date.now()))
  })
}

async function ciclo(): Promise<void> {
  const token = await leerMeta(META_TOKEN)
  if (!token) return
  for (let vuelta = 0; vuelta < 30; vuelta++) {
    const desde = Number(await leerMeta(META_DESDE)) || 0
    const lote = await db.pendientes.limit(LOTE).toArray()
    const { alumnos, registros } = await armarEnvio(lote)
    const res = await enviar<RespuestaSincronizar>('/sincronizar', { token, desde, alumnos, registros })
    await aplicarRespuesta(res, lote)
    // Sigue si quedó algo por bajar o algo nuevo por subir (lo que se juntó o se anotó mientras tanto).
    if (!res.mas && (await db.pendientes.count()) === 0) return
  }
}

// ---------- Cuándo ----------

interface Conexion {
  type?: string
  saveData?: boolean
  addEventListener?: (evento: 'change', fn: () => void) => void
}

function conexion(): Conexion | undefined {
  return (navigator as Navigator & { connection?: Conexion }).connection
}

/** Android avisa si está con Wi-Fi o con datos; iPhone y las PC no lo dicen. */
export function sabeSiEsWifi(): boolean {
  return typeof conexion()?.type === 'string'
}

export function esTelefono(): boolean {
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

/** Con Wi-Fi siempre sola. Con datos móviles (o en un teléfono que no dice qué tiene), lo que eligió el usuario. */
async function puedeSola(): Promise<boolean> {
  const c = conexion()
  const conDatos = c?.type === 'cellular' || c?.saveData === true
  const conWifi = !conDatos && typeof c?.type === 'string' && !['unknown', 'none', 'other'].includes(c.type)
  if (conWifi) return true
  if (!conDatos && !esTelefono()) return true
  return (await leerMeta(META_CON_DATOS)) !== 'manual'
}

export async function elegirConDatos(valor: ConDatos): Promise<void> {
  await escribirMeta(META_CON_DATOS, valor)
}

export type Problema = 'sin-conexion' | 'desconectado' | 'error' | null

interface EstadoSinc {
  trabajando: boolean
  problema: Problema
  mensaje: string
}

let estado: EstadoSinc = { trabajando: false, problema: null, mensaje: '' }
const oyentes = new Set<() => void>()

function cambiarEstado(cambio: Partial<EstadoSinc>): void {
  estado = { ...estado, ...cambio }
  oyentes.forEach((f) => f())
}

export function useEstadoSincronizacion(): EstadoSinc {
  return useSyncExternalStore(
    (f) => {
      oyentes.add(f)
      return () => oyentes.delete(f)
    },
    () => estado,
  )
}

let temporizador: ReturnType<typeof setTimeout> | undefined

export function pedirSincronizacion(): void {
  if (!API) return
  clearTimeout(temporizador)
  temporizador = setTimeout(() => {
    temporizador = undefined
    void sincronizarAhora().catch(() => {})
  }, ESPERA_TRAS_CAMBIO)
}

let enCurso: Promise<void> | null = null
let otraVez: { aMano: boolean } | null = null

/** `aMano`: lo pidió el usuario con el botón (sincroniza aunque esté con datos y en manual, y avisa si falla). */
export function sincronizarAhora(opciones: { aMano?: boolean } = {}): Promise<void> {
  const aMano = opciones.aMano === true
  if (enCurso) {
    otraVez = { aMano: aMano || (otraVez?.aMano ?? false) }
    return enCurso
  }
  enCurso = (async () => {
    try {
      let turno = { aMano }
      for (;;) {
        await unaVez(turno.aMano)
        if (!otraVez) break
        turno = otraVez
        otraVez = null
      }
    } finally {
      enCurso = null
    }
  })()
  return enCurso
}

async function unaVez(aMano: boolean): Promise<void> {
  if (!API || !(await leerMeta(META_TOKEN))) return
  if (!aMano && !(await puedeSola())) return
  if (!navigator.onLine) {
    cambiarEstado({ problema: 'sin-conexion', mensaje: '' })
    if (aMano) throw new SinConexion('Sin conexión')
    return
  }
  cambiarEstado({ trabajando: true })
  try {
    // Dos pestañas abiertas no sincronizan a la vez.
    if (navigator.locks) await navigator.locks.request('gym-rutinas-sincronizar', ciclo)
    else await ciclo()
    cambiarEstado({ problema: null, mensaje: '' })
  } catch (e) {
    if (e instanceof SinConexion) cambiarEstado({ problema: 'sin-conexion', mensaje: '' })
    else if (e instanceof ErrorServidor && e.estado === 401) {
      if (e.motivo === 'desconectado') await olvidarEsteDispositivo()
      cambiarEstado({ problema: 'desconectado', mensaje: e.message })
    }
    else cambiarEstado({ problema: 'error', mensaje: e instanceof Error ? e.message : String(e) })
    if (aMano) throw e
  } finally {
    cambiarEstado({ trabajando: false })
  }
}

async function siHaceRato(): Promise<void> {
  const ultima = Number(await leerMeta(META_ULTIMA)) || 0
  if ((await db.pendientes.count()) > 0 || Date.now() - ultima > MINIMO_AL_VOLVER) await sincronizarAhora()
}

/** Se llama una vez al abrir la app. */
export function iniciarSincronizacion(): void {
  if (!API) return
  const intentar = () => void siHaceRato().catch(() => {})
  intentar()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') intentar()
    // Se va de la app con algo recién anotado: se sube ya, sin esperar.
    else if (temporizador !== undefined) {
      clearTimeout(temporizador)
      temporizador = undefined
      void sincronizarAhora().catch(() => {})
    }
  })
  window.addEventListener('online', intentar)
  // Pasó de datos a Wi-Fi.
  conexion()?.addEventListener?.('change', intentar)
  setInterval(() => {
    if (document.visibilityState === 'visible') void sincronizarAhora().catch(() => {})
  }, CADA)
}

// ---------- Para las pantallas ----------

export interface Conectado {
  yo: Yo | null
  ultima: number | null
  pendientes: number
  conDatos: ConDatos
  /** Bytes usados este mes, aproximados. */
  consumo: number
  /** Lo desconectaron desde otro dispositivo y se borró lo que tenía. */
  desconectado: { cuando: number; rol: Rol } | null
}

export function useConectado(): Conectado | undefined {
  return useLiveQuery(async () => {
    const [token, yo, ultima, pendientes, conDatos, consumo, desconectado] = await Promise.all([
      leerMeta(META_TOKEN),
      leerYo(),
      leerMeta(META_ULTIMA),
      db.pendientes.count(),
      leerMeta(META_CON_DATOS),
      leerMeta(META_CONSUMO),
      leerMeta(META_DESCONECTADO),
    ])
    let bytes = 0
    try {
      const c = JSON.parse(consumo ?? 'null') as { mes: string; bytes: number } | null
      if (c?.mes === hoy().slice(0, 7)) bytes = c.bytes
    } catch {
      // Sin dato: cero.
    }
    let aviso: Conectado['desconectado'] = null
    try {
      aviso = desconectado ? (JSON.parse(desconectado) as Conectado['desconectado']) : null
    } catch {
      // Dato roto: sin aviso.
    }
    return {
      yo: token ? yo : null,
      ultima: ultima ? Number(ultima) : null,
      pendientes,
      conDatos: conDatos === 'manual' ? 'manual' : 'auto',
      consumo: bytes,
      desconectado: aviso,
    } satisfies Conectado
  })
}

/** El alumno ve solo su rutina: sin editar, sin otros alumnos. */
export function useEsAlumno(): boolean {
  return useConectado()?.yo?.rol === 'alumno'
}
