import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { LogIn } from 'lucide-react'
import { db } from '../lib/db'
import { avisar } from '../lib/aviso'
import { esIOS, estaInstalada } from '../lib/instalar'
import { codigoDelIcono, recordarCodigoParaInstalar } from '../lib/manifiesto'
import { LARGO_CODIGO, formatearCodigo, normalizarCodigo, type Yo } from '../lib/protocolo'
import { API, conectar, mensajeDeError, useYo, verCodigo } from '../lib/sincronizacion'
import { useVista } from '../lib/vista'
import { Boton, Campo, Encabezado, Pagina, Vacio, claseInput, useIrA } from '../componentes/ui'

/**
 * En iPhone, la app agregada a inicio abre siempre en el link con que se instaló (ver
 * manifiesto.ts): si ya entró, va directo a lo suyo.
 */
export default function Vincular() {
  const { codigo } = useParams()
  const yo = useYo()
  if (codigo && yo && esIOS() && estaInstalada()) return <Navigate to="/" replace />
  return <PantallaVincular />
}

/** Entrar con el link que mandó el profe (o el de otro dispositivo propio), o escribiendo el código. */
function PantallaVincular() {
  const { codigo: delLink } = useParams()
  const irA = useIrA()
  const yaConectado = useYo()
  const alumnosAca = useLiveQuery(() => db.alumnos.count())
  /** Hasta acá la usó sin profe: lo cargado son sus rutinas. */
  const veniaSolo = useVista() === 'solo'
  const [texto, setTexto] = useState(delLink ? formatearCodigo(delLink) : '')
  const [vista, setVista] = useState<{ codigo: string; yo: Yo } | null>(null)
  const [error, setError] = useState('')
  const [buscando, setBuscando] = useState(!!delLink && !!API)
  const [entrando, setEntrando] = useState(false)

  async function buscar(codigo: string) {
    setError('')
    setBuscando(true)
    try {
      setVista({ codigo: normalizarCodigo(codigo), yo: await verCodigo(codigo) })
    } catch (e) {
      setVista(null)
      setError(mensajeDeError(e))
    } finally {
      setBuscando(false)
    }
  }

  // Con el link, ya se sabe el código: se busca de quién es apenas abre.
  useEffect(() => {
    if (!delLink || !API) return
    let vigente = true
    verCodigo(delLink)
      .then(
        (yo) => vigente && setVista({ codigo: normalizarCodigo(delLink), yo }),
        (e: unknown) => vigente && setError(mensajeDeError(e)),
      )
      .finally(() => vigente && setBuscando(false))
    return () => {
      vigente = false
    }
  }, [delLink])

  async function entrar() {
    if (!vista) return
    setError('')
    setEntrando(true)
    try {
      const yo = await conectar(vista.codigo)
      recordarCodigoParaInstalar(vista.codigo)
      avisar(yo.rol === 'profe' ? 'Listo: conectado como profe' : `Listo, ${yo.nombre}: ya tenés tu rutina`)
      irA('/')
    } catch (e) {
      setError(mensajeDeError(e))
    } finally {
      setEntrando(false)
    }
  }

  const enSafariDeIphone = esIOS() && !estaInstalada()

  return (
    <>
      <Encabezado titulo="Conectar" volverA="/" />
      <Pagina>
        {!API ? (
          <Vacio titulo="Todavía no está disponible" texto="Esta versión de la app no tiene la sincronización en línea." />
        ) : vista ? (
          <section className="rounded-2xl border border-borde bg-sup p-4">
            <p className="text-sm text-texto-3">Con este código entrás como</p>
            <p className="mt-1 text-2xl font-semibold">{vista.yo.rol === 'profe' ? 'Profe' : vista.yo.nombre}</p>
            <p className="mt-3 text-sm text-texto-2">
              {vista.yo.rol === 'profe'
                ? 'Vas a ver todos los alumnos, sus rutinas y lo que anotan.'
                : 'Vas a ver tu rutina y anotar tus pesos. Lo que anotes lo ve tu profe, y los cambios que haga te llegan solos.'}
            </p>
            {yaConectado && (
              <p className="mt-3 rounded-xl bg-sup-2 px-3 py-2 text-sm text-texto-2">
                Este dispositivo ya está conectado como {yaConectado.rol === 'profe' ? 'profe' : yaConectado.nombre}: se cambia por este código.
              </p>
            )}
            {!!alumnosAca && vista.yo.rol === 'alumno' && (
              <p className="mt-3 rounded-xl bg-peligro-suave px-3 py-2 text-sm text-peligro">
                {veniaSolo
                  ? 'Las rutinas y los pesos que cargaste acá se reemplazan por los que tiene tu profe. Si los querés conservar, antes guardá una copia en Ajustes.'
                  : `Lo que hay cargado en este dispositivo (${alumnosAca} ${alumnosAca === 1 ? 'alumno' : 'alumnos'}) se reemplaza por tu rutina.`}
              </p>
            )}
            {!!alumnosAca && vista.yo.rol === 'profe' && !yaConectado && (
              <p className="mt-3 rounded-xl bg-sup-2 px-3 py-2 text-sm text-texto-2">
                {veniaSolo
                  ? 'Tus rutinas se suben y quedás como un alumno más de la lista.'
                  : alumnosAca === 1
                    ? 'El alumno que hay en este dispositivo se sube y queda junto con los demás.'
                    : `Los ${alumnosAca} alumnos que hay en este dispositivo se suben y quedan junto con los demás.`}
              </p>
            )}
            {enSafariDeIphone && (
              <p className="mt-3 rounded-xl bg-acento-suave px-3 py-2 text-sm text-texto">
                Para tenerla como app en el iPhone: tocá <span className="font-semibold">Compartir</span> (si no lo ves, está en el menú{' '}
                <span className="font-semibold">···</span>) y <span className="font-semibold">Agregar a inicio</span>.{' '}
                {codigoDelIcono() === vista.codigo ? (
                  <>
                    Abrila desde el ícono y tocá <span className="font-semibold">Entrar</span>. Si abre vacía, tocá «¿Te pasaron un link o un código?» y
                    escribí{' '}
                  </>
                ) : (
                  'Al abrirla desde el ícono, tocá «¿Te pasaron un link o un código?» y escribí '
                )}
                <span className="font-mono font-semibold">{formatearCodigo(vista.codigo)}</span>
              </p>
            )}
            {error && <p className="mt-3 text-sm text-peligro">{error}</p>}
            <div className="mt-4 grid gap-2">
              <Boton onClick={() => void entrar()} cargando={entrando}>
                {!entrando && <LogIn className="h-5 w-5" />} Entrar
              </Boton>
              <Boton
                variante="secundario"
                disabled={entrando}
                onClick={() => {
                  setVista(null)
                  setError('')
                }}
              >
                Usar otro código
              </Boton>
            </div>
          </section>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void buscar(texto)
            }}
            className="rounded-2xl border border-borde bg-sup p-4"
          >
            <Campo etiqueta="Código" ayuda="Lo tiene el link que te mandaron, o te lo pasan desde la app en Ajustes.">
              <input
                value={texto}
                onChange={(e) => setTexto(formatearCodigo(e.target.value).slice(0, LARGO_CODIGO + 1))}
                placeholder="ABCDE-FGHIJ"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                data-autofocus
                className={`${claseInput} font-mono text-xl tracking-wider`}
              />
            </Campo>
            {error && <p className="mt-3 text-sm text-peligro">{error}</p>}
            <Boton type="submit" className="mt-4 w-full" cargando={buscando} disabled={normalizarCodigo(texto).length !== LARGO_CODIGO}>
              Seguir
            </Boton>
          </form>
        )}
      </Pagina>
    </>
  )
}
