import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import type { RespuestaInvitacion } from '../lib/protocolo'
import { API, mensajeDeError, recuperarProfe } from '../lib/sincronizacion'
import { HojaCodigo } from '../componentes/EnLinea'
import { Boton, Campo, Encabezado, Pagina, Vacio, claseInput } from '../componentes/ui'

/**
 * Para el administrador: si el profe perdió todos sus dispositivos, con la llave de
 * recuperación sale un link nuevo de profe. No figura en ningún menú: se entra con la dirección.
 */
export default function Recuperar() {
  const [llave, setLlave] = useState('')
  const [invitacion, setInvitacion] = useState<RespuestaInvitacion | null>(null)
  const [hoja, setHoja] = useState(false)
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(false)

  async function generar() {
    setError('')
    setCargando(true)
    try {
      setInvitacion(await recuperarProfe(llave))
      setHoja(true)
    } catch (e) {
      setError(mensajeDeError(e))
    } finally {
      setCargando(false)
    }
  }

  return (
    <>
      <Encabezado titulo="Recuperar al profe" volverA="/" />
      <Pagina>
        {!API ? (
          <Vacio titulo="Todavía no está disponible" texto="Esta versión de la app no tiene la sincronización en línea." />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void generar()
            }}
            className="rounded-2xl border border-borde bg-sup p-4"
          >
            <p className="mb-4 text-sm text-texto-2">
              Si el profe perdió o cambió el teléfono y no tiene otro conectado, con la llave de recuperación le sacás un link nuevo (sirve 7 días). Después,
              en Ajustes → Dispositivos conectados, puede desconectar el teléfono perdido.
            </p>
            <Campo etiqueta="Llave de recuperación">
              <input
                value={llave}
                onChange={(e) => setLlave(e.target.value)}
                type="password"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className={`${claseInput} font-mono`}
              />
            </Campo>
            {error && <p className="mt-3 text-sm text-peligro">{error}</p>}
            <Boton type="submit" className="mt-4 w-full" cargando={cargando} disabled={!llave.trim()}>
              {!cargando && <KeyRound className="h-5 w-5" />} Sacar link del profe
            </Boton>
          </form>
        )}
      </Pagina>
      <HojaCodigo
        abierta={hoja}
        onCerrar={() => setHoja(false)}
        titulo="Link nuevo del profe"
        explicacion="Mandáselo al profe: lo abre en su teléfono, toca Entrar y vuelve a tener todos sus alumnos."
        invitacion={invitacion}
        textoAlCompartir="Tu link para entrar a Rutinas como profe"
      />
    </>
  )
}
