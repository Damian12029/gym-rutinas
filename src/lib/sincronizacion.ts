import { useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, escribirMeta, leerMeta, type Pendiente } from './db'
import type { Alumno, Registro } from './tipos'
import {
  estaVacio,
  fusionarAlumnos,
  fusionarDelAlumno,
  fusionarRegistros,
  mismoAlumno,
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
import { olvidarCodigoParaInstalar } from './manifiesto'
import { CANDADO_SINCRONIZAR, ventanaInactiva } from './ventanas'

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
/**
 * Al volver a la app no pregunta de nuevo si recién sincronizó. Con 5 s (2fed64b) y los avisos
 * de la red, un teléfono podía sincronizar casi sin parar y la base no le quedaba libre a las pantallas.
 */
const MINIMO_AL_VOLVER = 60_000
/**
 * Menos de 50 por escritura: con 50 o más, Dexie avisa "cambió toda la tabla" y todas las
 * pantallas que leen esa tabla vuelven a empezar su consulta.
 */
const TROZO = 40
/** Después de anotar, espera un poco: varias series seguidas viajan juntas. */
const ESPERA_TRAS_CAMBIO = 4_000
/**
 * Si otra ventana tiene el candado de sincronizar hace este rato, quedó congelada en segundo
 * plano: se lo saca. Los candados no vencen solos y esta no sincronizaría nunca más.
 */
const PLAZO_CANDADO = 15_000
/** Cabeceras y cifrado de cada pedido, aproximado, para la cuenta de datos usados. */
const BYTES_POR_PEDIDO = 900

export type ConDatos = 'auto' | 'manual'

// ---------- Pendientes ----------

const claveAlumno = (id: string) => `a:${id}`
const claveRegistro = (ejercicioId: string, fecha: string) => `r:${ejercicioId}|${fecha}`

/** Lo que volvió de una copia sigue marcado hasta que se sube, aunque en el medio se lo cambie. */
async function anotar(p: Omit<Pendiente, 'marca'>, restaurado: boolean): Promise<void> {
  const sigue = restaurado || (await db.pendientes.get(p.clave))?.restaurado
  await db.pendientes.put({ ...p, marca: uid(), ...(sigue ? { restaurado: true as const } : {}) })
  pedirSincronizacion()
}

/** Dentro de una transacción que incluya `db.pendientes`. `restaurado`: volvió de una copia y acá no estaba. */
export async function anotarAlumno(id: string, restaurado = false): Promise<void> {
  await anotar({ clave: claveAlumno(id), alumnoId: id }, restaurado)
}

/** Lo anotado del alumno lo borra el servidor junto con él: nada de eso falta subir. */
export async function anotarBajaAlumno(alumno: Alumno, cuando: number): Promise<void> {
  await db.pendientes.filter((p) => p.alumnoId === alumno.id).delete()
  await db.pendientes.put({ clave: claveAlumno(alumno.id), marca: uid(), alumnoId: alumno.id, baja: cuando, v: alumno.v })
  pedirSincronizacion()
}

export async function anotarRegistro(r: Pick<Registro, 'alumnoId' | 'ejercicioId' | 'fecha'>, restaurado = false): Promise<void> {
  await anotar({ clave: claveRegistro(r.ejercicioId, r.fecha), alumnoId: r.alumnoId, ejercicioId: r.ejercicioId, fecha: r.fecha }, restaurado)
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

/** Lo que quedó de lo anotado si se borró todo y falta subirlo: vacío, con la fecha de cada serie borrada. */
export async function borradoSinSubir(ejercicioId: string, fecha: string): Promise<Registro | undefined> {
  return (await db.pendientes.get(claveRegistro(ejercicioId, fecha)))?.registro
}

/**
 * Cuando vuelve algo que se había borrado acá: el servidor puede tenerlo más completo que la copia (si no
 * llegó a enterarse del borrado) y ya lo mandó una vez, así que no lo mandaría de nuevo. Se baja todo otra
 * vez para quedar igual que él. Dentro de una transacción que incluya `db.meta`.
 */
export async function bajarTodoDeNuevo(): Promise<void> {
  if (await leerMeta(META_TOKEN)) await escribirMeta(META_DESDE, '0')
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
  consumoSinAnotar += new Blob([texto]).size + new Blob([recibido]).size + BYTES_POR_PEDIDO
  if (!enCurso) void anotarConsumo().catch(() => {})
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

/**
 * Lo gastado que todavía no se anotó. Durante una sincronización se anota una sola vez al
 * final: cada escritura en `meta` hace que las pantallas que la leen vuelvan a empezar su
 * consulta, y con muchas seguidas no llegaban a mostrar nada (p. ej. "Mandarle la app").
 */
let consumoSinAnotar = 0

async function anotarConsumo(): Promise<void> {
  const bytes = consumoSinAnotar
  if (!bytes) return
  consumoSinAnotar = 0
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
  ponerYo(r.yo)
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
  ponerYo(null)
  olvidarCodigoParaInstalar()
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
  ponerYo(null)
  olvidarCodigoParaInstalar()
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

/**
 * Lo anotado de varios ejercicios y fechas en una sola consulta (de a uno, con 200 por viaje,
 * la base quedaba ocupada varios segundos en un teléfono y todas las pantallas esperaban).
 * Si quedaron dos para lo mismo (datos viejos), el primero es el que se usa al anotar.
 */
async function registrosPorClave(claves: [string, string][]): Promise<Map<string, Registro[]>> {
  const mapa = new Map<string, Registro[]>()
  if (!claves.length) return mapa
  for (const r of await db.registros.where('[ejercicioId+fecha]').anyOf(claves).toArray()) {
    const k = claveRegistro(r.ejercicioId, r.fecha)
    const lista = mapa.get(k)
    if (lista) lista.push(r)
    else mapa.set(k, [r])
  }
  return mapa
}

async function armarEnvio(lote: Pendiente[]): Promise<{ alumnos: FilaAlumno[]; registros: FilaRegistro[] }> {
  const alumnos: FilaAlumno[] = []
  const registros: FilaRegistro[] = []
  const deAlumnos = lote.filter((p) => p.clave.startsWith('a:'))
  const deRegistros = lote.filter((p): p is Pendiente & { ejercicioId: string; fecha: string } => !p.clave.startsWith('a:') && !!p.ejercicioId && !!p.fecha)
  await db.transaction('r', db.alumnos, db.registros, async () => {
    const locales = await db.alumnos.bulkGet(deAlumnos.map((p) => p.alumnoId))
    deAlumnos.forEach((p, i) => {
      const a = locales[i]
      if (a) {
        const alumno = { ...a }
        delete alumno.v
        alumnos.push({ id: a.id, v: a.v, actualizado: a.actualizado, baja: null, alumno, restaurado: p.restaurado })
      } else if (p.baja != null) {
        alumnos.push({ id: p.alumnoId, v: p.v, actualizado: p.baja, baja: p.baja, alumno: null })
      }
    })
    const porClave = await registrosPorClave(deRegistros.map((p) => [p.ejercicioId, p.fecha]))
    for (const p of deRegistros) {
      const r = porClave.get(claveRegistro(p.ejercicioId, p.fecha))?.[0]
      if (r) registros.push({ alumnoId: r.alumnoId, ejercicioId: r.ejercicioId, fecha: r.fecha, actualizado: r.actualizado, baja: null, registro: r, restaurado: p.restaurado })
      else if (p.baja != null && p.registro) {
        registros.push({ alumnoId: p.alumnoId, ejercicioId: p.ejercicioId, fecha: p.fecha, actualizado: p.baja, baja: p.baja, registro: p.registro })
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

async function aplicarAlumno(f: FilaAlumno, rol: Rol): Promise<void> {
  const clave = claveAlumno(f.id)
  const pendiente = await db.pendientes.get(clave)
  const local = await db.alumnos.get(f.id)
  if (pendiente && local && f.baja == null && f.alumno) {
    // Se cambió acá mientras viajaba: se juntan las dos versiones, y el resultado se sube sobre esta.
    const junto = rol === 'alumno' ? fusionarDelAlumno(f.alumno, local) : fusionarAlumnos(f.alumno, local)
    await db.alumnos.put({ ...junto, v: f.v })
    if (mismoAlumno(junto, f.alumno)) await db.pendientes.delete(clave)
    return
  }
  // Está borrado, pero lo de acá es más nuevo o volvió de una copia: queda, y se sube sobre esa versión.
  if (pendiente && local && (pendiente.restaurado || local.actualizado > f.actualizado)) {
    await db.alumnos.update(f.id, { v: f.v })
    return
  }
  if (pendiente && !local && pendiente.baja != null) {
    // Se borró acá, y es lo más nuevo: se sube sobre esa versión.
    if (pendiente.baja > f.actualizado) {
      await db.pendientes.update(clave, { v: f.v })
      return
    }
    // El cambio del otro es más nuevo. El borrado se sube igual: el servidor no lo toma y manda de nuevo
    // todo lo del alumno, que acá ya no está.
    if (f.baja == null) return
  }
  if (pendiente) await db.pendientes.delete(clave)
  if (f.baja != null || !f.alumno) await borrarAlumnoLocal(f.id)
  else await db.alumnos.put({ ...f.alumno, v: f.v })
}

/** Todo lo anotado que bajó, de una: se lee lo que hay acá con dos consultas y se escribe en bloque. */
async function aplicarRegistros(filas: FilaRegistro[]): Promise<void> {
  if (!filas.length) return
  const claves = filas.map((f) => claveRegistro(f.ejercicioId, f.fecha))
  const pendientes = await db.pendientes.bulkGet(claves)
  const locales = await registrosPorClave(filas.map((f) => [f.ejercicioId, f.fecha]))
  const borrar = new Set<string>()
  const poner = new Map<string, Registro>()
  const pendientesQueSeVan: string[] = []
  const pendientesQueCambian: Pendiente[] = []

  filas.forEach((f, i) => {
    const pendiente = pendientes[i]
    const deAca = locales.get(claves[i]) ?? []
    const local = deAca[0]
    // Está borrado, pero acá volvió de una copia: queda, y falta subirlo.
    if (f.baja != null && local && pendiente?.restaurado) return
    const mio = local ?? pendiente?.registro
    if (pendiente && mio && f.registro) {
      // Hay algo de acá sin subir: se juntan las dos versiones serie por serie y el resultado se sube.
      const junto = fusionarRegistros(f.registro, mio)
      for (const r of deAca) borrar.add(r.id)
      const sigue = { ...pendiente }
      if (estaVacio(junto)) {
        sigue.baja = junto.actualizado
        sigue.registro = junto
      } else {
        poner.set(junto.id, junto)
        delete sigue.baja
        delete sigue.registro
      }
      pendientesQueCambian.push(sigue)
      return
    }
    if (pendiente) pendientesQueSeVan.push(claves[i])
    for (const r of deAca) if (f.baja != null || !f.registro || r.id !== f.registro.id) borrar.add(r.id)
    if (f.baja == null && f.registro) poner.set(f.registro.id, f.registro)
  })

  for (const id of poner.keys()) borrar.delete(id)
  if (borrar.size) await db.registros.bulkDelete([...borrar])
  const aPoner = [...poner.values()]
  for (let i = 0; i < aPoner.length; i += TROZO) await db.registros.bulkPut(aPoner.slice(i, i + TROZO))
  if (pendientesQueSeVan.length) await db.pendientes.bulkDelete(pendientesQueSeVan)
  for (let i = 0; i < pendientesQueCambian.length; i += TROZO) await db.pendientes.bulkPut(pendientesQueCambian.slice(i, i + TROZO))
}

/** False si se desconectó mientras viajaba el pedido: lo que bajó no se guarda. */
async function aplicarRespuesta(res: RespuestaSincronizar, lote: Pendiente[], desde: number): Promise<boolean> {
  return db.transaction('rw', [db.alumnos, db.registros, db.pendientes, db.sala, db.meta], async () => {
    if (!(await leerMeta(META_TOKEN))) return false
    // Lo que se subió y no se volvió a tocar mientras viajaba ya no está pendiente.
    const actuales = await db.pendientes.bulkGet(lote.map((p) => p.clave))
    const subidos = lote.filter((p, i) => actuales[i]?.marca === p.marca).map((p) => p.clave)
    if (subidos.length) await db.pendientes.bulkDelete(subidos)
    for (const f of res.alumnos) await aplicarAlumno(f, res.yo.rol)
    await aplicarRegistros(res.registros)
    // Si se restauró una copia mientras viajaba, hay que bajar todo de nuevo: no se adelanta.
    if ((Number(await leerMeta(META_DESDE)) || 0) === desde) await escribirMeta(META_DESDE, String(res.hasta))
    // Casi nunca cambia: se escribe solo si cambió (ver `consumoSinAnotar`).
    const yo = JSON.stringify(res.yo)
    if (JSON.stringify(yoActual) !== yo) await escribirMeta(META_YO, yo)
    return true
  })
}

async function ciclo(): Promise<void> {
  const token = await leerMeta(META_TOKEN)
  if (!token) return
  for (let vuelta = 0; vuelta < 30; vuelta++) {
    // Otra ventana pasó a estar en uso: sigue ella.
    if (ventanaInactiva()) return
    const inicio = performance.now()
    const desde = Number(await leerMeta(META_DESDE)) || 0
    const lote = await db.pendientes.limit(LOTE).toArray()
    const { alumnos, registros } = await armarEnvio(lote)
    const res = await enviar<RespuestaSincronizar>('/sincronizar', { token, desde, alumnos, registros })
    if (!(await aplicarRespuesta(res, lote, desde))) return
    ponerYo(res.yo)
    anotarVuelta({
      ms: Math.round(performance.now() - inicio),
      subio: alumnos.length + registros.length,
      bajo: res.alumnos.length + res.registros.length,
      mas: res.mas,
    })
    // Sigue si quedó algo por bajar (o hay que bajar todo de nuevo) o por subir (lo que se juntó o se anotó mientras tanto).
    if (!res.mas && Number(await leerMeta(META_DESDE)) === res.hasta && (await db.pendientes.count()) === 0) break
  }
  await escribirMeta(META_ULTIMA, String(Date.now()))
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

// ---------- Diagnóstico ----------
// En memoria, no en la base: se ve en Ajustes aunque la base esté ocupada.

export interface Diagnostico {
  /** Pedidos a /sincronizar desde que se abrió la app. */
  vueltas: number
  bajadas: number
  subidas: number
  ultima: { cuando: number; ms: number; bajo: number; subio: number; mas: boolean } | null
  /** Qué disparó cada sincronización (y cuántos avisos de la red llegaron). */
  motivos: Record<string, number>
}

let diagnostico: Diagnostico = { vueltas: 0, bajadas: 0, subidas: 0, ultima: null, motivos: {} }
const oyentesDiagnostico = new Set<() => void>()

function cambiarDiagnostico(cambio: (d: Diagnostico) => Diagnostico): void {
  diagnostico = cambio(diagnostico)
  oyentesDiagnostico.forEach((f) => f())
}

function anotarVuelta(v: { ms: number; subio: number; bajo: number; mas: boolean }): void {
  cambiarDiagnostico((d) => ({ ...d, vueltas: d.vueltas + 1, bajadas: d.bajadas + v.bajo, subidas: d.subidas + v.subio, ultima: { cuando: Date.now(), ...v } }))
}

function anotarMotivo(motivo: string): void {
  cambiarDiagnostico((d) => ({ ...d, motivos: { ...d.motivos, [motivo]: (d.motivos[motivo] ?? 0) + 1 } }))
}

export function useDiagnostico(): Diagnostico {
  return useSyncExternalStore(
    (f) => {
      oyentesDiagnostico.add(f)
      return () => oyentesDiagnostico.delete(f)
    },
    () => diagnostico,
  )
}

let temporizador: ReturnType<typeof setTimeout> | undefined

export function pedirSincronizacion(): void {
  if (!API) return
  clearTimeout(temporizador)
  temporizador = setTimeout(() => {
    temporizador = undefined
    void sincronizarAhora({ motivo: 'anotó algo' }).catch(() => {})
  }, ESPERA_TRAS_CAMBIO)
}

let enCurso: Promise<void> | null = null
let otraVez: { aMano: boolean } | null = null

/** `aMano`: lo pidió el usuario con el botón (sincroniza aunque esté con datos y en manual, y avisa si falla). */
export function sincronizarAhora(opciones: { aMano?: boolean; motivo?: string } = {}): Promise<void> {
  const aMano = opciones.aMano === true
  anotarMotivo(opciones.motivo ?? (aMano ? 'a mano' : 'otro'))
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
      void anotarConsumo().catch(() => {})
    }
  })()
  return enCurso
}

/**
 * Antes de restaurar una copia: que este dispositivo se entere de lo que se borró en otro. Si no, acá el alumno
 * todavía está, la copia no trae nada nuevo y se va al sincronizar. Con mala señal no se espera más de 5 segundos.
 */
export async function ponerseAlDia(): Promise<void> {
  await Promise.race([sincronizarAhora({ aMano: true, motivo: 'antes de restaurar' }).catch(() => {}), new Promise((r) => setTimeout(r, 5000))])
}

async function conCandado(fn: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return fn()
  const control = new AbortController()
  const plazo = setTimeout(() => control.abort(), PLAZO_CANDADO)
  let concedido = false
  try {
    await navigator.locks.request(CANDADO_SINCRONIZAR, { signal: control.signal }, () => {
      concedido = true
      clearTimeout(plazo)
      return fn()
    })
  } catch (e) {
    if (concedido || !control.signal.aborted) throw e
    anotarMotivo('candado trabado')
    await navigator.locks.request(CANDADO_SINCRONIZAR, { steal: true }, fn)
  } finally {
    clearTimeout(plazo)
  }
}

async function unaVez(aMano: boolean): Promise<void> {
  if (!API || ventanaInactiva() || !(await leerMeta(META_TOKEN))) return
  if (!aMano && !(await puedeSola())) return
  if (!navigator.onLine) {
    cambiarEstado({ problema: 'sin-conexion', mensaje: '' })
    if (aMano) throw new SinConexion('Sin conexión')
    return
  }
  cambiarEstado({ trabajando: true })
  try {
    await conCandado(ciclo)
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

/**
 * Hasta la versión del 26/12/2026, un alumno borrado que volvía con una copia quedaba solo en este dispositivo:
 * el servidor lo seguía dando por borrado y no guardaba lo que se le anotaba. Se lo reconoce porque se subió
 * y nunca volvió con su versión. Se sube como restaurado, con todo lo suyo.
 */
async function subirLosQueQuedaronSoloAca(): Promise<void> {
  await db.transaction('rw', db.alumnos, db.registros, db.pendientes, db.meta, async () => {
    if (!(await leerMeta(META_TOKEN))) return
    for (const a of await db.alumnos.filter((x) => x.v === undefined).toArray()) {
      if (await db.pendientes.get(claveAlumno(a.id))) continue
      await anotarAlumno(a.id, true)
      for (const r of await db.registros.where('alumnoId').equals(a.id).toArray()) await anotarRegistro(r, true)
    }
  })
}

async function siHaceRato(motivo: string): Promise<void> {
  if (enCurso) return
  const ultima = Number(await leerMeta(META_ULTIMA)) || 0
  if ((await db.pendientes.count()) > 0 || Date.now() - ultima > MINIMO_AL_VOLVER) await sincronizarAhora({ motivo })
}

/** Se llama una vez al abrir la app. */
export function iniciarSincronizacion(): void {
  if (!API) return
  leerYoDeLaBase()
  // Otra ventana conectó o desconectó este dispositivo.
  window.addEventListener('storage', (e) => {
    if (e.key === CLAVE_YO_LOCAL) avisarYo(yoGuardadoLocal())
  })
  const intentar = (motivo: string) => void siHaceRato(motivo).catch(() => {})
  void subirLosQueQuedaronSoloAca()
    .catch(() => {})
    .then(() => intentar('al abrir'))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') intentar('al volver')
    // Se va de la app con algo recién anotado: se sube ya, sin esperar.
    else if (temporizador !== undefined) {
      clearTimeout(temporizador)
      temporizador = undefined
      void sincronizarAhora({ motivo: 'al salir' }).catch(() => {})
    }
  })
  window.addEventListener('online', () => intentar('volvió la señal'))
  // Pasó de datos a Wi-Fi. Android también avisa cada vez que cambia la velocidad que mide:
  // eso no dispara nada (se cuenta para el diagnóstico).
  let tipoRed = conexion()?.type
  conexion()?.addEventListener?.('change', () => {
    anotarMotivo('aviso de la red')
    const tipo = conexion()?.type
    if (tipo === tipoRed) return
    tipoRed = tipo
    intentar('cambió la red')
  })
  setInterval(() => {
    if (document.visibilityState === 'visible') void sincronizarAhora({ motivo: 'cada 2 min' }).catch(() => {})
  }, CADA)
}

// ---------- Para las pantallas ----------

/** Lo que muestra el estado de la sincronización. Quién es este dispositivo está en `useYo`. */
export interface Conectado {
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
    const [ultima, pendientes, conDatos, consumo, desconectado] = await Promise.all([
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
      ultima: ultima ? Number(ultima) : null,
      pendientes,
      conDatos: conDatos === 'manual' ? 'manual' : 'auto',
      consumo: bytes,
      desconectado: aviso,
    } satisfies Conectado
  })
}

// ---------- Quién es este dispositivo ----------
// En memoria y en localStorage: las pantallas lo tienen al instante, sin esperar a la base
// (si estaba ocupada, el botón "Mandarle la app" y la nube tardaban minutos en aparecer).

const CLAVE_YO_LOCAL = 'gym-rutinas.yo'

function yoGuardadoLocal(): Yo | null | undefined {
  try {
    const crudo = localStorage.getItem(CLAVE_YO_LOCAL)
    return crudo === null ? undefined : (JSON.parse(crudo) as Yo | null)
  } catch {
    return undefined
  }
}

function guardarYoLocal(yo: Yo | null): void {
  try {
    localStorage.setItem(CLAVE_YO_LOCAL, JSON.stringify(yo))
  } catch {
    // Sin localStorage queda en memoria hasta que se cierre la app.
  }
}

/** undefined: todavía no se sabe (la primera vez con esta versión, hasta que responde la base). */
let yoActual: Yo | null | undefined = API ? yoGuardadoLocal() : null
const oyentesYo = new Set<() => void>()

function avisarYo(yo: Yo | null | undefined): void {
  if (JSON.stringify(yo) === JSON.stringify(yoActual)) return
  yoActual = yo
  oyentesYo.forEach((f) => f())
}

function ponerYo(yo: Yo | null): void {
  guardarYoLocal(yo)
  avisarYo(yo)
}

/** Lo que dice la base manda: se lee una vez al abrir la app, sin consulta viva. */
function leerYoDeLaBase(): void {
  Promise.all([leerMeta(META_TOKEN), leerYo()]).then(
    ([token, yo]) => ponerYo(token ? yo : null),
    () => {},
  )
}

/** Quién es este dispositivo (null: no está conectado). */
export function useYo(): Yo | null | undefined {
  return useSyncExternalStore(
    (f) => {
      oyentesYo.add(f)
      return () => oyentesYo.delete(f)
    },
    () => yoActual,
  )
}
