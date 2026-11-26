import { llaveAlAzar, normalizarCodigo } from '../../src/lib/protocolo'
import { esNum, esObj, esTexto } from '../../src/lib/validar'
import { Base, ErrorPedido } from './base'
import { describirDispositivo } from './dispositivo'

// Todo va por POST con el cuerpo en JSON como texto plano y el token adentro: para el
// navegador es un pedido "simple" y no manda antes la consulta de permisos (CORS).

const MAX_CUERPO = 4_000_000

export async function atender(base: Base, pedido: Request): Promise<Response> {
  try {
    if (pedido.method !== 'POST') throw new ErrorPedido(405, 'Método no permitido')
    const ruta = new URL(pedido.url).pathname
    const cuerpo = await leerCuerpo(pedido)
    switch (ruta) {
      case '/alta': {
        // La llave se muestra una sola vez: del servidor solo queda su hash.
        const llave = llaveAlAzar()
        const hash = await hashToken(llave)
        return json({ ...base.alta(hash), llave })
      }
      case '/recuperar': {
        const hash = await hashToken(normalizarCodigo(texto(cuerpo.llave)))
        return json(base.recuperar(hash))
      }
      case '/invitacion':
        return json({ yo: base.verInvitacion(texto(cuerpo.codigo)) })
      case '/vincular': {
        const codigo = texto(cuerpo.codigo)
        const token = tokenAlAzar()
        const hash = await hashToken(token)
        return json({ token, yo: base.vincular(codigo, hash, describirDispositivo(pedido.headers.get('user-agent') ?? '')) })
      }
      case '/sincronizar': {
        // Sin `await` entre autenticar y sincronizar: en el Durable Object nada se mete en el medio.
        const hash = await hashDelCuerpo(cuerpo)
        const acceso = base.autenticar(hash)
        return json(base.sincronizar(acceso, { desde: entero(cuerpo.desde), alumnos: lista(cuerpo.alumnos), registros: lista(cuerpo.registros) }))
      }
      case '/invitaciones': {
        const hash = await hashDelCuerpo(cuerpo)
        const acceso = base.autenticar(hash)
        const alumnoId = esTexto(cuerpo.alumnoId) && cuerpo.alumnoId ? cuerpo.alumnoId : undefined
        return json(base.invitacion(acceso, { alumnoId, nuevo: cuerpo.nuevo === true }))
      }
      case '/dispositivos': {
        const hash = await hashDelCuerpo(cuerpo)
        return json(base.dispositivos(base.autenticar(hash)))
      }
      case '/dispositivos/desconectar': {
        const hash = await hashDelCuerpo(cuerpo)
        base.desconectarDispositivo(base.autenticar(hash), entero(cuerpo.id))
        return json({ ok: true })
      }
      case '/salir': {
        const hash = await hashDelCuerpo(cuerpo)
        base.salir(base.autenticar(hash))
        return json({ ok: true })
      }
      default:
        throw new ErrorPedido(404, 'No existe')
    }
  } catch (e) {
    if (e instanceof ErrorPedido) return json({ error: e.message, ...(e.motivo ? { motivo: e.motivo } : {}) }, e.estado)
    console.error('pedido fallido', e instanceof Error ? e.message : e)
    return json({ error: 'Error del servidor. Probá de nuevo en un rato.' }, 500)
  }
}

async function leerCuerpo(pedido: Request): Promise<Record<string, unknown>> {
  if (Number(pedido.headers.get('content-length') ?? 0) > MAX_CUERPO) throw new ErrorPedido(413, 'El envío es demasiado grande')
  const crudo = await pedido.text()
  if (crudo.length > MAX_CUERPO) throw new ErrorPedido(413, 'El envío es demasiado grande')
  if (!crudo) return {}
  let x: unknown
  try {
    x = JSON.parse(crudo)
  } catch {
    throw new ErrorPedido(400, 'Pedido inválido')
  }
  if (!esObj(x)) throw new ErrorPedido(400, 'Pedido inválido')
  return x
}

function texto(x: unknown): string {
  return esTexto(x) ? x : ''
}

function entero(x: unknown): number {
  return esNum(x) && Number.isInteger(x) && x >= 0 ? x : 0
}

function lista(x: unknown): unknown[] {
  if (x === undefined) return []
  if (!Array.isArray(x)) throw new ErrorPedido(400, 'Pedido inválido')
  return x
}

async function hashDelCuerpo(cuerpo: Record<string, unknown>): Promise<string> {
  if (!esTexto(cuerpo.token) || !cuerpo.token) throw new ErrorPedido(401, 'Este dispositivo no está conectado', 'desconocido')
  return hashToken(cuerpo.token)
}

export async function hashToken(token: string): Promise<string> {
  const resumen = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(resumen), (b) => b.toString(16).padStart(2, '0')).join('')
}

function tokenAlAzar(): string {
  const azar = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...azar))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function json(datos: unknown, estado = 200): Response {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
