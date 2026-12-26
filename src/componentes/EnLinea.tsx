import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Cloud, CloudOff, CloudUpload, Copy, Link2, Loader2, MonitorSmartphone, RefreshCw, Share2, Smartphone } from 'lucide-react'
import { avisar, avisarError } from '../lib/aviso'
import { formatearCodigo, type RespuestaInvitacion } from '../lib/protocolo'
import {
  API,
  desconectar,
  elegirConDatos,
  esTelefono,
  linkDeCodigo,
  mensajeDeError,
  pedirCodigo,
  sabeSiEsWifi,
  sincronizarAhora,
  useConectado,
  useEstadoSincronizacion,
  useYo,
} from '../lib/sincronizacion'
import { fechaCorta, fechaLarga, fechaISO } from '../lib/util'
import { useVista } from '../lib/vista'
import { Boton, BotonIcono, Confirmar, Hoja, cx, useIrA } from './ui'

async function sincronizarConAviso(): Promise<void> {
  try {
    await sincronizarAhora({ aMano: true })
    avisar('Sincronizado')
  } catch (e) {
    avisar(mensajeDeError(e), 'error')
  }
}

function haceRato(ms: number): string {
  const min = Math.floor((Date.now() - ms) / 60_000)
  if (min < 1) return 'recién'
  if (min < 60) return `hace ${min} min`
  const horas = Math.floor(min / 60)
  if (horas < 24) return `hace ${horas} h`
  return `el ${fechaLarga(fechaISO(new Date(ms)))}`
}

function formatoBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}

function cambios(n: number): string {
  return n === 1 ? '1 cambio' : `${n} cambios`
}

/** Botón chico del encabezado: cómo está la sincronización, y tocándolo se sincroniza. */
export function IndicadorSinc() {
  // Se muestra apenas se sabe que está conectado (al instante); lo demás llega cuando la base responde.
  const yo = useYo()
  const c = useConectado()
  const e = useEstadoSincronizacion()
  if (!API || !yo) return null
  const pendientes = c?.pendientes ?? 0
  let icono = <Cloud className="h-5 w-5" />
  let etiqueta = c?.ultima ? `Sincronizado ${haceRato(c.ultima)}` : 'Sincronizar'
  if (e.trabajando) {
    icono = <RefreshCw className="h-5 w-5 animate-spin" />
    etiqueta = 'Sincronizando'
  } else if (e.problema) {
    icono = <CloudOff className={cx('h-5 w-5', e.problema === 'desconectado' && 'text-peligro')} />
    etiqueta = e.problema === 'desconectado' ? 'Este dispositivo se desconectó' : pendientes ? `Sin conexión: ${cambios(pendientes)} sin subir` : 'Sin conexión'
  } else if (pendientes > 0) {
    icono = <CloudUpload className="h-5 w-5 text-acento" />
    etiqueta = `${cambios(pendientes)} sin subir: tocá para sincronizar`
  }
  return (
    <BotonIcono etiqueta={etiqueta} className="relative" onClick={() => void sincronizarConAviso()}>
      {icono}
      {pendientes > 0 && !e.trabajando && (
        <span className="absolute right-1 top-1 min-w-4 rounded-full bg-acento-boton px-1 text-[10px] font-semibold leading-4 text-sobre-acento tabular-nums">
          {pendientes > 99 ? '99+' : pendientes}
        </span>
      )}
    </BotonIcono>
  )
}

function textoVence(vence: number): string {
  const fecha = new Date(vence)
  if (fechaISO(fecha) !== fechaISO(new Date())) return `Sirve hasta el ${fechaCorta(fechaISO(fecha))}`
  return `Sirve hasta las ${fecha.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`
}

/** Código grande para escribir a mano y link para mandar por WhatsApp o copiar. */
export function HojaCodigo({
  abierta,
  onCerrar,
  titulo,
  explicacion,
  invitacion,
  textoAlCompartir,
  onCambiar,
}: {
  abierta: boolean
  onCerrar: () => void
  titulo: string
  explicacion: string
  invitacion: RespuestaInvitacion | null
  textoAlCompartir: string
  /** Para el link del alumno: hacer uno nuevo (el anterior deja de servir). */
  onCambiar?: () => void
}) {
  const link = invitacion ? linkDeCodigo(invitacion.codigo) : ''
  const puedeCompartir = typeof navigator.share === 'function'

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link)
      avisar('Link copiado')
    } catch {
      avisar('No se pudo copiar: mantené apretado el link y copialo a mano', 'error')
    }
  }

  async function compartir() {
    try {
      await navigator.share({ title: 'Rutinas', text: textoAlCompartir, url: link })
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      await copiar()
    }
  }

  return (
    <Hoja abierta={abierta} onCerrar={onCerrar} titulo={titulo} cerrarAlTocarFuera>
      {!invitacion ? (
        <div className="flex justify-center py-8 text-texto-3">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <>
          <p className="text-sm text-texto-2">{explicacion}</p>
          <div className="mt-4 rounded-2xl bg-sup-2 px-4 py-4 text-center">
            <p className="text-xs font-semibold uppercase tracking-wide text-texto-3">Código</p>
            <p className="mt-1 select-all font-mono text-3xl font-semibold tracking-wider">{formatearCodigo(invitacion.codigo)}</p>
            {invitacion.vence && <p className="mt-1 text-xs text-texto-3">{textoVence(invitacion.vence)}</p>}
          </div>
          <p className="mt-3 select-all break-all text-center text-xs text-texto-3">{link}</p>
          <div className="mt-4 grid gap-2">
            {puedeCompartir && (
              <Boton onClick={() => void compartir()}>
                <Share2 className="h-5 w-5" /> Mandar (WhatsApp, mail...)
              </Boton>
            )}
            <Boton variante={puedeCompartir ? 'secundario' : 'primario'} onClick={() => void copiar()}>
              <Copy className="h-5 w-5" /> Copiar link
            </Boton>
            <Boton variante="secundario" onClick={onCerrar}>
              Listo
            </Boton>
          </div>
          {onCambiar && (
            <button type="button" onClick={onCambiar} className="mt-3 w-full rounded-xl px-2 py-2 text-center text-xs font-semibold text-texto-3 active:bg-sup-2">
              ¿Se lo mandaste a otra persona? Hacer un link nuevo (el anterior deja de servir)
            </button>
          )}
        </>
      )}
    </Hoja>
  )
}

/** `ultima` undefined: la base todavía no respondió. */
function textoEstado(pendientes: number, ultima: number | null | undefined, trabajando: boolean, problema: string | null, mensaje: string): string {
  if (trabajando) return 'Sincronizando...'
  if (problema === 'desconectado') return 'Este dispositivo se desconectó. Para volver, entrá con un código nuevo.'
  if (problema === 'sin-conexion') return pendientes ? `Sin conexión: ${cambios(pendientes)} esperan para subir.` : 'Sin conexión. Se sincroniza cuando vuelva.'
  if (problema === 'error') return `No se pudo sincronizar: ${mensaje}`
  if (pendientes) return `${cambios(pendientes)} sin subir.`
  if (ultima) return `Todo sincronizado ${haceRato(ultima)}.`
  return ultima === undefined ? '' : 'Todavía no se sincronizó.'
}

/** Sección "En línea" de Ajustes. Quién es se sabe al instante; los números, cuando responde la base. */
export function EnLineaAjustes() {
  const yo = useYo()
  const c = useConectado()
  const e = useEstadoSincronizacion()
  const irA = useIrA()
  const solo = useVista() === 'solo'
  const [hoja, setHoja] = useState(false)
  const [invitacion, setInvitacion] = useState<RespuestaInvitacion | null>(null)
  const [saliendo, setSaliendo] = useState(false)

  if (yo === undefined) return null

  if (!yo) {
    return (
      <>
        <p className="text-sm text-texto-2">
          {solo
            ? 'Tus datos están solo en este dispositivo. Si más adelante tenés un profe que use la app, conectate con el link o el código que te pase.'
            : 'Los datos están solo en este dispositivo. Con el link o el código que te pasaron, se guardan en línea y se ven en todos tus dispositivos.'}
        </p>
        <Boton variante={solo ? 'secundario' : 'primario'} className="mt-4 w-full" onClick={() => irA('/vincular')}>
          <Link2 className="h-5 w-5" /> Conectar con un código
        </Boton>
      </>
    )
  }

  const esProfe = yo.rol === 'profe'
  const pendientes = c?.pendientes ?? 0

  async function abrirCodigo() {
    setInvitacion(null)
    setHoja(true)
    try {
      setInvitacion(await pedirCodigo())
    } catch (err) {
      setHoja(false)
      avisar(mensajeDeError(err), 'error')
    }
  }

  return (
    <>
      <p className="font-semibold">{esProfe ? 'Conectado como profe' : `Conectado como ${yo.nombre}`}</p>
      <p className={cx('mt-1 min-h-5 text-sm', e.problema ? 'text-peligro' : 'text-texto-2')}>
        {textoEstado(pendientes, c?.ultima, e.trabajando, e.problema, e.mensaje)}
      </p>
      <Boton className="mt-4 w-full" cargando={e.trabajando} onClick={() => void sincronizarConAviso()}>
        {!e.trabajando && <RefreshCw className="h-5 w-5" />} Sincronizar ahora
      </Boton>

      {esTelefono() && (
        <div className="mt-5">
          <p className="text-sm font-medium">Con datos móviles</p>
          <div role="radiogroup" aria-label="Sincronizar con datos móviles" className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-sup-2 p-1">
            {(['auto', 'manual'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={c?.conDatos === v}
                onClick={() => void elegirConDatos(v)}
                className={cx('h-10 rounded-lg text-sm font-semibold', c?.conDatos === v ? 'bg-sup text-texto shadow-sm' : 'text-texto-2')}
              >
                {v === 'auto' ? 'Automática' : 'Manual'}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-texto-3">
            {sabeSiEsWifi()
              ? 'Con Wi-Fi se sincroniza sola siempre. Manual: con datos, solo cuando tocás Sincronizar.'
              : 'Este teléfono no le avisa a la app si está con Wi-Fi o con datos: lo que elijas vale siempre. Manual: solo cuando tocás Sincronizar.'}
          </p>
        </div>
      )}

      <p className="mt-4 text-sm text-texto-2">
        Datos usados este mes: <span className="font-semibold tabular-nums text-texto">{c ? formatoBytes(c.consumo) : '–'}</span>
        <span className="text-texto-3"> (aprox.)</span>
      </p>

      <div className="mt-4 grid gap-2">
        <Boton variante="secundario" onClick={() => void abrirCodigo()}>
          <MonitorSmartphone className="h-5 w-5" /> Entrar desde la compu u otro teléfono
        </Boton>
        <Link
          to="/dispositivos"
          className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-sup-2 px-4 text-base font-semibold text-texto active:brightness-95"
        >
          <Smartphone className="h-5 w-5" /> {esProfe ? 'Dispositivos conectados' : 'Tus dispositivos'}
        </Link>
        <Boton variante="fantasma" className="text-peligro active:bg-peligro-suave" onClick={() => setSaliendo(true)}>
          Desconectar este dispositivo
        </Boton>
      </div>

      <HojaCodigo
        abierta={hoja}
        onCerrar={() => setHoja(false)}
        titulo="Entrar desde otro dispositivo"
        explicacion={
          esProfe
            ? 'Abrí el link en la compu o en el otro teléfono, o entrá a la app y escribí el código en Ajustes → Conectar. Entra como profe, con todos tus alumnos.'
            : 'Abrí el link en la compu o en el otro teléfono, o entrá a la app y escribí el código en Ajustes → Conectar. Vas a ver tu rutina y lo que anotaste.'
        }
        invitacion={invitacion}
        textoAlCompartir="Para entrar a Rutinas desde otro dispositivo"
      />

      <Confirmar
        abierta={saliendo}
        titulo="¿Desconectar este dispositivo?"
        texto={
          esProfe
            ? pendientes
              ? `Hay ${cambios(pendientes)} sin subir que van a quedar solo acá. Lo demás sigue en línea y en este dispositivo.`
              : 'Deja de sincronizar. Lo cargado sigue en línea y en este dispositivo.'
            : 'Se borra tu rutina de este dispositivo. La seguís teniendo en línea: para volver, abrí de nuevo el link de tu profe.'
        }
        accion="Desconectar"
        onCerrar={() => setSaliendo(false)}
        onConfirmar={async () => {
          try {
            await desconectar()
            avisar('Dispositivo desconectado')
          } catch (err) {
            avisarError(err)
          }
        }}
      />
    </>
  )
}
