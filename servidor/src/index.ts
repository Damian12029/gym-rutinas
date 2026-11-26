import { DurableObject } from 'cloudflare:workers'
import { Base, type Sql, type Valor } from './base'
import { atender } from './http'

export interface Env {
  BASE: DurableObjectNamespace<BaseRutinas>
}

class SqlDurable implements Sql {
  private readonly storage: DurableObjectStorage
  constructor(storage: DurableObjectStorage) {
    this.storage = storage
  }
  filas<T>(consulta: string, ...valores: Valor[]): T[] {
    return this.storage.sql.exec(consulta, ...valores).toArray() as unknown as T[]
  }
  ejecutar(consulta: string, ...valores: Valor[]): void {
    this.storage.sql.exec(consulta, ...valores).toArray()
  }
  transaccion<T>(fn: () => T): T {
    return this.storage.transactionSync(fn)
  }
}

/**
 * Toda la base del gimnasio vive en un solo Durable Object con SQLite: atiende un pedido
 * por vez, así que juntar lo que llega de dos teléfonos nunca se pisa.
 */
export class BaseRutinas extends DurableObject<Env> {
  private readonly base: Base

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.base = new Base(new SqlDurable(ctx.storage))
    this.base.migrar()
  }

  override async fetch(pedido: Request): Promise<Response> {
    return atender(this.base, pedido)
  }
}

export default {
  async fetch(pedido: Request, env: Env): Promise<Response> {
    if (pedido.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
        },
      })
    }
    const respuesta = await env.BASE.get(env.BASE.idFromName('principal')).fetch(pedido)
    const conCors = new Response(respuesta.body, respuesta)
    conCors.headers.set('Access-Control-Allow-Origin', '*')
    return conCors
  },
} satisfies ExportedHandler<Env>
