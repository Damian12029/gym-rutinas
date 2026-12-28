import type { Alumno, Registro } from '../../src/lib/tipos'
import {
  LARGO_CODIGO,
  codigoAlAzar,
  estaVacio,
  fusionarAlumnos,
  fusionarDelAlumno,
  fusionarRegistros,
  mismoAlumno,
  mismoRegistro,
  normalizarCodigo,
  normalizarRegistro,
  sellarRutinas,
  vaciarRegistro,
  type DispositivoConectado,
  type FilaAlumno,
  type FilaRegistro,
  type MotivoRechazo,
  type RespuestaInvitacion,
  type RespuestaSincronizar,
  type Rol,
  type Yo,
} from '../../src/lib/protocolo'
import { esNum, esObj, esTexto, leerAlumno, leerRegistro } from '../../src/lib/validar'

export type Valor = string | number | null

/** Lo mínimo de SQLite que usa la base: en Cloudflare, el SQL del Durable Object; en los tests, sql.js. */
export interface Sql {
  filas<T>(consulta: string, ...valores: Valor[]): T[]
  ejecutar(consulta: string, ...valores: Valor[]): void
  transaccion<T>(fn: () => T): T
}

export class ErrorPedido extends Error {
  readonly estado: number
  readonly motivo: MotivoRechazo | undefined
  constructor(estado: number, mensaje: string, motivo?: MotivoRechazo) {
    super(mensaje)
    this.estado = estado
    this.motivo = motivo
  }
}

export interface Acceso {
  id: number
  tokenHash: string
  rol: Rol
  alumnoId: string | null
}

const HORA = 3_600_000
const DIA = 24 * HORA
/** El código para entrar desde otro dispositivo (la PC, otro teléfono). */
export const VENCE_OTRO_DISPOSITIVO = HORA
/** El primer link del profe, que se genera al crear el espacio. */
export const VENCE_ALTA = 7 * DIA
/** Un dispositivo que no se usó en un año queda desconectado. */
export const SIN_USO_MAXIMO = 365 * DIA
export const POR_PAGINA = 200
export const MAX_FILAS_POR_PEDIDO = 500
const MAX_LARGO_ALUMNO = 500_000

const ESQUEMA = [
  `CREATE TABLE IF NOT EXISTS ajustes (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)`,
  // Cada alumno es un documento con sus rutinas, días y ejercicios adentro, como en el teléfono.
  // `seq` es el orden de llegada al servidor: cada dispositivo pide "lo nuevo desde tal número".
  `CREATE TABLE IF NOT EXISTS alumnos (
     id TEXT PRIMARY KEY,
     datos TEXT,
     actualizado INTEGER NOT NULL,
     baja INTEGER,
     seq INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS alumnos_seq ON alumnos (seq)`,
  // Uno por ejercicio y fecha: si el profe y el alumno anotan el mismo ejercicio el mismo día
  // en dos teléfonos, es la misma fila y se juntan en vez de duplicarse.
  `CREATE TABLE IF NOT EXISTS registros (
     ejercicio_id TEXT NOT NULL,
     fecha TEXT NOT NULL,
     id TEXT NOT NULL,
     alumno_id TEXT NOT NULL,
     datos TEXT,
     actualizado INTEGER NOT NULL,
     baja INTEGER,
     seq INTEGER NOT NULL,
     PRIMARY KEY (ejercicio_id, fecha)
   )`,
  `CREATE INDEX IF NOT EXISTS registros_seq ON registros (seq)`,
  `CREATE INDEX IF NOT EXISTS registros_alumno ON registros (alumno_id, seq)`,
  // El código va en claro: el profe vuelve a compartir el mismo link del alumno cuantas veces quiera.
  `CREATE TABLE IF NOT EXISTS invitaciones (
     codigo TEXT PRIMARY KEY,
     rol TEXT NOT NULL,
     alumno_id TEXT,
     creada INTEGER NOT NULL,
     vence INTEGER,
     baja INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS invitaciones_alumno ON invitaciones (alumno_id)`,
  // Un dispositivo conectado. Del token se guarda solo el hash.
  `CREATE TABLE IF NOT EXISTS accesos (
     id INTEGER PRIMARY KEY,
     token_hash TEXT NOT NULL UNIQUE,
     rol TEXT NOT NULL,
     alumno_id TEXT,
     codigo TEXT NOT NULL,
     dispositivo TEXT NOT NULL DEFAULT '',
     creado INTEGER NOT NULL,
     usado INTEGER NOT NULL,
     baja INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS accesos_alumno ON accesos (alumno_id)`,
]

interface AlumnoBD {
  id: string
  datos: string | null
  actualizado: number
  baja: number | null
  seq: number
}

interface RegistroBD {
  ejercicio_id: string
  fecha: string
  id: string
  alumno_id: string
  datos: string | null
  actualizado: number
  baja: number | null
  seq: number
}

interface InvitacionBD {
  codigo: string
  rol: Rol
  alumno_id: string | null
  vence: number | null
  baja: number | null
}

interface AccesoBD {
  id: number
  rol: Rol
  alumno_id: string | null
  dispositivo: string
  creado: number
  usado: number
  baja: number | null
}

interface Cambio {
  t: 'a' | 'r'
  seq: number
  id: string
  alumno_id: string
  ejercicio_id: string | null
  fecha: string | null
  datos: string | null
  actualizado: number
  baja: number | null
}

interface EntradaAlumno {
  id: string
  v: number | undefined
  actualizado: number
  baja: number | null
  alumno: Alumno | null
  restaurado: boolean
}

interface EntradaRegistro {
  alumnoId: string
  ejercicioId: string
  fecha: string
  actualizado: number
  baja: number | null
  registro: Registro | null
  restaurado: boolean
}

export class Base {
  private readonly sql: Sql
  private readonly ahora: () => number

  constructor(sql: Sql, ahora: () => number = Date.now) {
    this.sql = sql
    this.ahora = ahora
  }

  migrar(): void {
    for (const sentencia of ESQUEMA) this.sql.ejecutar(sentencia)
  }

  // ---------- Entrar ----------

  /** Primer link del profe. Anda una sola vez en la vida de la base. */
  alta(llaveHash: string): RespuestaInvitacion {
    return this.sql.transaccion(() => {
      if (this.ajuste('alta') !== undefined) throw new ErrorPedido(403, 'El espacio ya está creado')
      const ahora = this.ahora()
      this.guardarAjuste('alta', String(ahora))
      this.guardarAjuste('llave', llaveHash)
      return this.crearInvitacion('profe', null, ahora + VENCE_ALTA)
    })
  }

  /** El profe perdió todos sus dispositivos: con la llave de recuperación sale un link nuevo de profe. */
  recuperar(llaveHash: string): RespuestaInvitacion {
    return this.sql.transaccion(() => {
      const guardada = this.ajuste('llave')
      if (!guardada || guardada !== llaveHash) throw new ErrorPedido(403, 'La llave no es correcta')
      return this.crearInvitacion('profe', null, this.ahora() + VENCE_ALTA)
    })
  }

  /** Para mostrar "Vas a entrar como Juan" antes de conectar el dispositivo. */
  verInvitacion(codigo: string): Yo {
    return this.sql.transaccion(() => this.yoDe(this.invitacionVigente(codigo)))
  }

  /** `dispositivo`: para reconocerlo en la lista ("iPhone · Safari"). */
  vincular(codigo: string, tokenHash: string, dispositivo = ''): Yo {
    return this.sql.transaccion(() => {
      const inv = this.invitacionVigente(codigo)
      const yo = this.yoDe(inv)
      const ahora = this.ahora()
      this.sql.ejecutar(
        `INSERT INTO accesos (token_hash, rol, alumno_id, codigo, dispositivo, creado, usado) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tokenHash,
        inv.rol,
        inv.alumno_id,
        inv.codigo,
        dispositivo.slice(0, 80),
        ahora,
        ahora,
      )
      return yo
    })
  }

  /** El dispositivo que pide, si sigue conectado. El último uso se anota como mucho una vez por hora. */
  autenticar(tokenHash: string): Acceso {
    const acceso = this.sql.transaccion((): Acceso | null => {
      const [a] = this.sql.filas<AccesoBD>(`SELECT * FROM accesos WHERE token_hash = ?`, tokenHash)
      const ahora = this.ahora()
      if (!a) throw new ErrorPedido(401, 'Este dispositivo no está conectado. Entrá de nuevo con tu link.', 'desconocido')
      if (a.baja != null) {
        // Al enterarse borra lo que tiene y olvida su token: si después el alumno vuelve, este acceso ya no es de nadie.
        this.sql.ejecutar(`UPDATE accesos SET baja = ? WHERE id = ?`, ahora, a.id)
        return null
      }
      if (ahora - a.usado > SIN_USO_MAXIMO) throw new ErrorPedido(401, 'Este dispositivo se desconectó por no usarse en un año. Entrá de nuevo con tu link.', 'vencido')
      if (ahora - a.usado > HORA) this.sql.ejecutar(`UPDATE accesos SET usado = ? WHERE id = ?`, ahora, a.id)
      return { id: a.id, tokenHash, rol: a.rol, alumnoId: a.alumno_id }
    })
    if (!acceso) throw new ErrorPedido(401, 'Este dispositivo fue desconectado.', 'desconectado')
    return acceso
  }

  salir(acceso: Acceso): void {
    this.sql.ejecutar(`UPDATE accesos SET baja = ? WHERE id = ? AND baja IS NULL`, this.ahora(), acceso.id)
  }

  /** El profe ve todos los dispositivos conectados (los suyos y los de cada alumno); el alumno, los suyos. */
  dispositivos(acceso: Acceso): DispositivoConectado[] {
    const limite = this.ahora() - SIN_USO_MAXIMO
    const filas = this.sql.filas<AccesoBD & { alumno: string | null }>(
      `SELECT a.*, json_extract(al.datos, '$.nombre') AS alumno
       FROM accesos a LEFT JOIN alumnos al ON al.id = a.alumno_id
       WHERE a.baja IS NULL AND a.usado > ? AND (? = 'profe' OR a.alumno_id = ?)
       ORDER BY a.rol = 'alumno', alumno, a.usado DESC`,
      limite,
      acceso.rol,
      acceso.alumnoId,
    )
    return filas.map((f) => ({
      id: f.id,
      rol: f.rol,
      alumnoId: f.alumno_id,
      alumno: f.alumno,
      descripcion: f.dispositivo || 'Dispositivo',
      conectado: f.creado,
      usado: f.usado,
      esEste: f.id === acceso.id,
    }))
  }

  /**
   * Corta un dispositivo (p. ej. un teléfono perdido): no ve ni anota más, y la próxima vez que
   * se conecte borra lo que tenga guardado. El alumno solo puede cortar los suyos.
   */
  desconectarDispositivo(acceso: Acceso, id: number): void {
    this.sql.transaccion(() => {
      const [a] = this.sql.filas<AccesoBD>(`SELECT * FROM accesos WHERE id = ? AND baja IS NULL`, id)
      if (!a || (acceso.rol !== 'profe' && a.alumno_id !== acceso.alumnoId)) throw new ErrorPedido(404, 'Ese dispositivo ya no está conectado')
      this.sql.ejecutar(`UPDATE accesos SET baja = ? WHERE id = ?`, this.ahora(), id)
    })
  }

  /**
   * Sin alumno: código para entrar desde otro dispositivo con el mismo acceso de quien lo
   * pide (vence en una hora). Con alumno (solo el profe): el link del alumno, que no vence y
   * es siempre el mismo, salvo que se pida uno nuevo: ahí el anterior deja de servir para
   * entrar (los dispositivos ya conectados siguen andando).
   */
  invitacion(acceso: Acceso, pedido: { alumnoId?: string; nuevo?: boolean }): RespuestaInvitacion {
    return this.sql.transaccion(() => {
      const ahora = this.ahora()
      if (!pedido.alumnoId) return this.crearInvitacion(acceso.rol, acceso.alumnoId, ahora + VENCE_OTRO_DISPOSITIVO)
      if (acceso.rol !== 'profe') throw new ErrorPedido(403, 'Solo el profe comparte el link de un alumno')
      const [alumno] = this.sql.filas<{ baja: number | null }>(`SELECT baja FROM alumnos WHERE id = ?`, pedido.alumnoId)
      if (!alumno || alumno.baja != null) throw new ErrorPedido(409, 'Ese alumno todavía no se subió. Sincronizá y probá de nuevo.')
      if (pedido.nuevo) {
        this.sql.ejecutar(
          `UPDATE invitaciones SET baja = ? WHERE alumno_id = ? AND rol = 'alumno' AND vence IS NULL AND baja IS NULL`,
          ahora,
          pedido.alumnoId,
        )
      } else {
        const [vigente] = this.sql.filas<{ codigo: string }>(
          `SELECT codigo FROM invitaciones WHERE alumno_id = ? AND rol = 'alumno' AND vence IS NULL AND baja IS NULL ORDER BY creada DESC LIMIT 1`,
          pedido.alumnoId,
        )
        if (vigente) return { codigo: vigente.codigo, vence: null }
      }
      return this.crearInvitacion('alumno', pedido.alumnoId, null)
    })
  }

  // ---------- Sincronizar ----------

  /**
   * Primero aplica lo que manda el dispositivo y después le devuelve lo que cambió desde
   * `desde` (lo suyo incluido, ya con la versión del servidor). El alumno ve, anota y cambia
   * solo lo suyo; de las rutinas, lo único que no puede es borrar una que cargó el profe.
   */
  sincronizar(acceso: Acceso, pedido: { desde: number; alumnos: unknown[]; registros: unknown[] }): RespuestaSincronizar {
    if (pedido.alumnos.length + pedido.registros.length > MAX_FILAS_POR_PEDIDO) throw new ErrorPedido(413, 'Demasiados cambios en un solo envío')
    return this.sql.transaccion(() => {
      let seq = Number(this.ajuste('seq') ?? 0)
      const siguiente = () => ++seq
      const devolver = new Set<string>()

      for (const crudo of pedido.alumnos) {
        const f = leerFilaAlumno(crudo)
        if (acceso.rol === 'profe') {
          if (f) this.aplicarAlumno(f, siguiente)
        } else if (acceso.alumnoId && !(f?.id === acceso.alumnoId && this.aplicarDelAlumno(f, siguiente))) {
          // No entró nada (p. ej. quiso borrar una del profe): se le devuelve lo que hay para que su teléfono vuelva atrás.
          devolver.add(acceso.alumnoId)
        }
      }
      for (const crudo of pedido.registros) {
        const f = leerFilaRegistro(crudo)
        if (f) this.aplicarRegistro(acceso, f, siguiente)
      }
      this.guardarAjuste('seq', String(seq))

      // Si el dispositivo viene de una base anterior (más adelante que esta), que baje todo de nuevo.
      const desde = pedido.desde > seq ? 0 : pedido.desde
      const cambios = this.cambiosDesde(acceso, desde)
      const mas = cambios.length > POR_PAGINA
      const pagina = mas ? cambios.slice(0, POR_PAGINA) : cambios
      const respuesta: RespuestaSincronizar = {
        hasta: pagina.length ? pagina[pagina.length - 1].seq : desde,
        mas,
        alumnos: [],
        registros: [],
        yo: this.yoDeAcceso(acceso),
      }
      for (const c of pagina) {
        if (c.t === 'a') {
          devolver.delete(c.id)
          respuesta.alumnos.push(filaAlumnoDe(c, acceso.rol === 'alumno'))
        } else {
          respuesta.registros.push(filaRegistroDe(c))
        }
      }
      for (const id of devolver) {
        const [a] = this.sql.filas<AlumnoBD>(`SELECT id, datos, actualizado, baja, seq FROM alumnos WHERE id = ?`, id)
        if (a) respuesta.alumnos.push(filaAlumnoDe(a, true))
      }
      return respuesta
    })
  }

  private aplicarAlumno(f: EntradaAlumno, siguiente: () => number): void {
    const [cur] = this.sql.filas<AlumnoBD>(`SELECT id, datos, actualizado, baja, seq FROM alumnos WHERE id = ?`, f.id)
    if (!cur) {
      // Un borrado de algo que nunca se subió no tiene nada que avisar.
      if (f.baja == null) this.guardarAlumno(f.id, f.alumno, f.actualizado, null, siguiente())
      return
    }
    // Directo: el dispositivo partió de la última versión. Si no, otro lo cambió en el medio.
    const directo = f.v !== undefined && f.v === cur.seq
    // La fecha guardada nunca retrocede, así una copia vieja de otro teléfono no le gana después.
    const actualizado = Math.max(f.actualizado, cur.actualizado)
    if (f.alumno && cur.datos && cur.baja == null) {
      const actual = JSON.parse(cur.datos) as Alumno
      // Una versión anterior de la app no le pone fecha a lo que cambia: se la pone el servidor.
      const alumno = directo ? sellarRutinas(actual, f.alumno, f.actualizado) : fusionarAlumnos(actual, f.alumno)
      if (directo || !mismoAlumno(alumno, actual)) this.guardarAlumno(f.id, alumno, actualizado, null, siguiente())
      return
    }
    // Uno de los dos es un borrado: gana el más nuevo, o lo que se trajo a propósito de una copia de seguridad.
    if (!directo && !f.restaurado && f.actualizado <= cur.actualizado) {
      if (f.baja != null && cur.baja == null) this.mandarDeNuevo(f.id, siguiente)
      return
    }
    // Restaurar cuenta como recién cambiado: no le gana un borrado de antes que otro dispositivo suba después.
    this.guardarAlumno(f.id, f.alumno, f.restaurado ? Math.max(actualizado, this.ahora()) : actualizado, f.baja, siguiente())
    if (f.baja != null && cur.baja == null) this.darDeBajaLoDelAlumno(f.id, actualizado, siguiente)
    if (f.baja == null) this.reconectarAlAlumno(f.id)
  }

  /** Lo que cambió el alumno en sus rutinas. False si no quedó nada para guardar. */
  private aplicarDelAlumno(f: EntradaAlumno, siguiente: () => number): boolean {
    const [cur] = this.sql.filas<AlumnoBD>(`SELECT id, datos, actualizado, baja, seq FROM alumnos WHERE id = ?`, f.id)
    if (!f.alumno || !cur?.datos || cur.baja != null) return false
    const actual = JSON.parse(cur.datos) as Alumno
    const alumno = fusionarDelAlumno(actual, f.alumno)
    if (mismoAlumno(alumno, actual) || JSON.stringify(alumno).length > MAX_LARGO_ALUMNO) return false
    // `actualizado` es de los cambios del profe: con él se decide si se borra al alumno y qué nombre
    // y notas quedan. Lo que cambia el alumno lleva su fecha adentro, rutina por rutina.
    this.guardarAlumno(f.id, alumno, cur.actualizado, null, siguiente())
    return true
  }

  private aplicarRegistro(acceso: Acceso, f: EntradaRegistro, siguiente: () => number): void {
    if (acceso.rol === 'alumno' && f.alumnoId !== acceso.alumnoId) return
    const [alumno] = this.sql.filas<{ baja: number | null }>(`SELECT baja FROM alumnos WHERE id = ?`, f.alumnoId)
    if (!alumno || alumno.baja != null) return
    const [cur] = this.sql.filas<RegistroBD>(`SELECT * FROM registros WHERE ejercicio_id = ? AND fecha = ?`, f.ejercicioId, f.fecha)
    if (cur && cur.alumno_id !== f.alumnoId) return
    const actual = cur ? registroDe(cur) : null
    // Un borrado trae el registro vacío con la fecha de cada serie; si no la trae, se borra todo en ese momento.
    let entrante = f.registro
    if (entrante && f.baja != null && !estaVacio(entrante)) entrante = vaciarRegistro(entrante, f.baja)
    if (!entrante && actual) entrante = vaciarRegistro(actual, f.actualizado)
    if (!entrante) return
    // Lo que volvió de una copia de seguridad entra tal cual, como si no se hubiera borrado.
    if (!actual || !cur || (f.restaurado && cur.baja != null)) {
      if (!estaVacio(entrante)) this.guardarRegistro(normalizarRegistro(entrante), siguiente())
      return
    }
    // Serie por serie gana lo último: da lo mismo quién sincronice primero.
    const junto = fusionarRegistros(actual, entrante)
    if (mismoRegistro(junto, actual) && (cur.baja != null) === estaVacio(junto)) return
    this.guardarRegistro(junto, siguiente())
  }

  /** El profe borró al alumno: se va lo anotado y se desconectan sus dispositivos y links. */
  private darDeBajaLoDelAlumno(alumnoId: string, cuando: number, siguiente: () => number): void {
    const vigentes = this.sql.filas<RegistroBD>(`SELECT * FROM registros WHERE alumno_id = ? AND baja IS NULL`, alumnoId)
    for (const r of vigentes) this.guardarRegistro(vaciarRegistro(registroDe(r), cuando), siguiente())
    const ahora = this.ahora()
    this.sql.ejecutar(`UPDATE accesos SET baja = ? WHERE alumno_id = ? AND baja IS NULL`, ahora, alumnoId)
    this.sql.ejecutar(`UPDATE invitaciones SET baja = ? WHERE alumno_id = ? AND baja IS NULL`, ahora, alumnoId)
  }

  /**
   * Lo borraron en un dispositivo, pero acá ganó un cambio más nuevo: ahí ya no queda nada del alumno, y lo
   * que ese dispositivo había bajado antes no se le mandaría otra vez. Con números nuevos le llega todo.
   */
  private mandarDeNuevo(alumnoId: string, siguiente: () => number): void {
    this.sql.ejecutar(`UPDATE alumnos SET seq = ? WHERE id = ?`, siguiente(), alumnoId)
    const vigentes = this.sql.filas<{ ejercicio_id: string; fecha: string }>(`SELECT ejercicio_id, fecha FROM registros WHERE alumno_id = ? AND baja IS NULL`, alumnoId)
    for (const r of vigentes) this.sql.ejecutar(`UPDATE registros SET seq = ? WHERE ejercicio_id = ? AND fecha = ?`, siguiente(), r.ejercicio_id, r.fecha)
  }

  /**
   * Volvió un alumno borrado: andan de nuevo su link y los dispositivos que se cortaron al borrarlo
   * (no los que se habían desconectado aparte).
   */
  private reconectarAlAlumno(alumnoId: string): void {
    // El último link de un alumno solo se corta al borrarlo: su baja es la de todo lo que se cortó con él.
    const [link] = this.sql.filas<{ baja: number | null }>(
      `SELECT baja FROM invitaciones WHERE alumno_id = ? AND rol = 'alumno' AND vence IS NULL ORDER BY rowid DESC LIMIT 1`,
      alumnoId,
    )
    if (link?.baja == null) return
    this.sql.ejecutar(`UPDATE accesos SET baja = NULL WHERE alumno_id = ? AND baja = ?`, alumnoId, link.baja)
    this.sql.ejecutar(`UPDATE invitaciones SET baja = NULL WHERE alumno_id = ? AND baja = ?`, alumnoId, link.baja)
  }

  private guardarAlumno(id: string, alumno: Alumno | null, actualizado: number, baja: number | null, seq: number): void {
    // La fecha de adentro del documento es la misma que la de la fila.
    const datos = alumno ? JSON.stringify({ ...alumno, actualizado }) : null
    this.sql.ejecutar(
      `INSERT INTO alumnos (id, datos, actualizado, baja, seq) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET datos = excluded.datos, actualizado = excluded.actualizado, baja = excluded.baja, seq = excluded.seq`,
      id,
      datos,
      actualizado,
      baja,
      seq,
    )
  }

  /** Si quedó sin pesos ni nota es un borrado: se guarda igual, con la fecha de cada serie. */
  private guardarRegistro(r: Registro, seq: number): void {
    this.sql.ejecutar(
      `INSERT INTO registros (ejercicio_id, fecha, id, alumno_id, datos, actualizado, baja, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (ejercicio_id, fecha) DO UPDATE SET id = excluded.id, alumno_id = excluded.alumno_id, datos = excluded.datos,
         actualizado = excluded.actualizado, baja = excluded.baja, seq = excluded.seq`,
      r.ejercicioId,
      r.fecha,
      r.id,
      r.alumnoId,
      JSON.stringify(r),
      r.actualizado,
      estaVacio(r) ? r.actualizado : null,
      seq,
    )
  }

  private cambiosDesde(acceso: Acceso, desde: number): Cambio[] {
    const limite = POR_PAGINA + 1
    if (acceso.rol === 'profe') {
      return this.sql.filas<Cambio>(
        `SELECT 'a' AS t, seq, id, id AS alumno_id, NULL AS ejercicio_id, NULL AS fecha, datos, actualizado, baja FROM alumnos WHERE seq > ?
         UNION ALL
         SELECT 'r' AS t, seq, id, alumno_id, ejercicio_id, fecha, datos, actualizado, baja FROM registros WHERE seq > ?
         ORDER BY seq LIMIT ?`,
        desde,
        desde,
        limite,
      )
    }
    return this.sql.filas<Cambio>(
      `SELECT 'a' AS t, seq, id, id AS alumno_id, NULL AS ejercicio_id, NULL AS fecha, datos, actualizado, baja FROM alumnos WHERE seq > ? AND id = ?
       UNION ALL
       SELECT 'r' AS t, seq, id, alumno_id, ejercicio_id, fecha, datos, actualizado, baja FROM registros WHERE seq > ? AND alumno_id = ?
       ORDER BY seq LIMIT ?`,
      desde,
      acceso.alumnoId,
      desde,
      acceso.alumnoId,
      limite,
    )
  }

  // ---------- Invitaciones y ajustes ----------

  private invitacionVigente(texto: string): InvitacionBD {
    const codigo = normalizarCodigo(texto)
    if (codigo.length !== LARGO_CODIGO) throw new ErrorPedido(404, 'Ese código no es válido. Revisá que esté completo.')
    const [inv] = this.sql.filas<InvitacionBD>(`SELECT codigo, rol, alumno_id, vence, baja FROM invitaciones WHERE codigo = ?`, codigo)
    if (!inv || inv.baja != null) throw new ErrorPedido(404, 'Ese código no existe o ya no sirve. Pedí uno nuevo.')
    if (inv.vence != null && inv.vence <= this.ahora()) throw new ErrorPedido(404, 'Ese código venció. Pedí uno nuevo.')
    return inv
  }

  private yoDe(inv: InvitacionBD): Yo {
    return this.yoDeAcceso({ id: 0, tokenHash: '', rol: inv.rol, alumnoId: inv.alumno_id })
  }

  private yoDeAcceso(acceso: Acceso): Yo {
    if (acceso.rol === 'profe') return { rol: 'profe', alumnoId: null, nombre: 'Profe' }
    const [a] = this.sql.filas<AlumnoBD>(`SELECT id, datos, actualizado, baja, seq FROM alumnos WHERE id = ?`, acceso.alumnoId)
    if (!a || a.baja != null || !a.datos) throw new ErrorPedido(401, 'Ese alumno ya no está')
    return { rol: 'alumno', alumnoId: acceso.alumnoId, nombre: (JSON.parse(a.datos) as Alumno).nombre }
  }

  private crearInvitacion(rol: Rol, alumnoId: string | null, vence: number | null): RespuestaInvitacion {
    const codigo = codigoAlAzar()
    this.sql.ejecutar(
      `INSERT INTO invitaciones (codigo, rol, alumno_id, creada, vence) VALUES (?, ?, ?, ?, ?)`,
      codigo,
      rol,
      alumnoId,
      this.ahora(),
      vence,
    )
    return { codigo, vence }
  }

  private ajuste(clave: string): string | undefined {
    return this.sql.filas<{ valor: string }>(`SELECT valor FROM ajustes WHERE clave = ?`, clave)[0]?.valor
  }

  private guardarAjuste(clave: string, valor: string): void {
    this.sql.ejecutar(`INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor`, clave, valor)
  }
}

// ---------- Lectura de lo que manda el dispositivo ----------

function leerVersion(x: unknown): number | undefined | null {
  if (x === undefined || x === null) return undefined
  return esNum(x) && Number.isInteger(x) && x >= 0 ? x : null
}

function leerBaja(x: unknown): number | null | undefined {
  if (x === undefined || x === null) return null
  return esNum(x) ? x : undefined
}

function leerFilaAlumno(x: unknown): EntradaAlumno | null {
  if (!esObj(x) || !esTexto(x.id) || x.id.length === 0 || x.id.length > 64 || !esNum(x.actualizado)) return null
  const v = leerVersion(x.v)
  const baja = leerBaja(x.baja)
  if (v === null || baja === undefined) return null
  if (baja != null) return { id: x.id, v, actualizado: baja, baja, alumno: null, restaurado: false }
  const alumno = leerAlumno(x.alumno)
  if (!alumno || alumno.id !== x.id || JSON.stringify(alumno).length > MAX_LARGO_ALUMNO) return null
  return { id: x.id, v, actualizado: x.actualizado, baja: null, alumno, restaurado: x.restaurado === true }
}

function leerFilaRegistro(x: unknown): EntradaRegistro | null {
  if (!esObj(x) || !esTexto(x.alumnoId) || !esTexto(x.ejercicioId) || !esTexto(x.fecha) || !esNum(x.actualizado)) return null
  if (x.ejercicioId.length > 64 || x.alumnoId.length > 64) return null
  const baja = leerBaja(x.baja)
  if (baja === undefined) return null
  const base = { alumnoId: x.alumnoId, ejercicioId: x.ejercicioId, fecha: x.fecha, actualizado: baja ?? x.actualizado, baja, restaurado: baja == null && x.restaurado === true }
  if (x.registro == null) return baja != null ? { ...base, registro: null } : null
  const registro = leerRegistro(x.registro)
  if (!registro || registro.alumnoId !== x.alumnoId || registro.ejercicioId !== x.ejercicioId || registro.fecha !== x.fecha) return null
  if (registro.pesos.length > 30 || registro.nota.length > 2000 || registro.nombre.length > 200) return null
  return { ...base, registro }
}

function filaAlumnoDe(c: Pick<Cambio, 'id' | 'seq' | 'actualizado' | 'baja' | 'datos'>, paraElAlumno: boolean): FilaAlumno {
  let alumno = c.datos ? (JSON.parse(c.datos) as Alumno) : null
  // Las notas son del profe sobre el alumno: al alumno no le llegan.
  if (alumno && paraElAlumno) alumno = { ...alumno, notas: '' }
  return { id: c.id, v: c.seq, actualizado: c.actualizado, baja: c.baja, alumno }
}

function filaRegistroDe(c: Cambio): FilaRegistro {
  return {
    alumnoId: c.alumno_id,
    ejercicioId: c.ejercicio_id ?? '',
    fecha: c.fecha ?? '',
    actualizado: c.actualizado,
    baja: c.baja,
    registro: c.datos ? (JSON.parse(c.datos) as Registro) : null,
  }
}

/** Lo guardado de una fila de registros. Una baja de antes de guardar las fechas por serie viene sin datos. */
function registroDe(r: RegistroBD): Registro {
  if (r.datos) return JSON.parse(r.datos) as Registro
  return { id: r.id, alumnoId: r.alumno_id, ejercicioId: r.ejercicio_id, fecha: r.fecha, clave: '', nombre: '', pesos: [], nota: '', actualizado: r.actualizado }
}
