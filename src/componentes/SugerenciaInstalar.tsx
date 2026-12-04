import { useState } from 'react'
import { Smartphone, X } from 'lucide-react'
import { avisarError } from '../lib/aviso'
import { esIOS, estaInstalada, instalar, usePuedeInstalar } from '../lib/instalar'
import { codigoDelIcono } from '../lib/manifiesto'
import { useYo } from '../lib/sincronizacion'
import { Boton } from './ui'

const CLAVE_SIN_INSTALAR = 'rutinas:ocultarInstalar'

function leerLocal(clave: string): string | null {
  try {
    return localStorage.getItem(clave)
  } catch {
    return null
  }
}

function escribirLocal(clave: string, valor: string): void {
  try {
    localStorage.setItem(clave, valor)
  } catch {
    // Modo privado o almacenamiento bloqueado: el cartel vuelve a aparecer, nada más.
  }
}

function Compartir() {
  return (
    <>
      tocá <span className="font-semibold">Compartir</span> (si no lo ves, está en el menú <span className="font-semibold">···</span>) y después{' '}
      <span className="font-semibold">Agregar a inicio</span>
    </>
  )
}

/**
 * En iPhone la app instalada guarda los datos aparte de Safari: hay que avisarlo
 * antes de que se cargue nada. En Android, el botón reemplaza al cartel de Chrome.
 * El alumno conectado en Safari no pierde nada: el ícono entra con el código de su link.
 */
export function SugerenciaInstalar({ hayAlumnos = false }: { hayAlumnos?: boolean }) {
  const puedeInstalar = usePuedeInstalar()
  const yo = useYo()
  const [oculta, setOculta] = useState(() => leerLocal(CLAVE_SIN_INSTALAR) === '1')
  const ios = esIOS()
  if (oculta || estaInstalada() || (!ios && !puedeInstalar)) return null

  return (
    <div className="mb-4 rounded-2xl border border-borde bg-sup px-4 py-3">
      <div className="flex items-start gap-3">
        <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-acento" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold">Instalá la app en el teléfono</p>
          {ios && yo?.rol === 'alumno' ? (
            <p className="mt-1 text-texto-2">
              {codigoDelIcono() ? 'En Safari ' : 'Abrí en Safari el link que te mandó tu profe, '}
              <Compartir />. Al abrirla desde el ícono, tocá <span className="font-semibold">Entrar</span>.
            </p>
          ) : ios ? (
            <>
              <p className="mt-1 text-texto-2">
                En Safari <Compartir />. Hacelo antes de cargar alumnos: lo que cargues acá no pasa a la app instalada.
              </p>
              {hayAlumnos && (
                <p className="mt-1 text-texto-2">Para llevar lo que ya cargaste: Ajustes → Guardar copia, y en la app instalada, Ajustes → Restaurar.</p>
              )}
            </>
          ) : (
            <>
              <p className="mt-1 text-texto-2">Queda con su ícono, abre sin internet y el teléfono cuida mejor los datos.</p>
              <Boton className="mt-3 h-10 text-sm" onClick={() => void instalar().catch(avisarError)}>
                Instalar
              </Boton>
            </>
          )}
        </div>
        <button
          type="button"
          aria-label="Ocultar sugerencia"
          onClick={() => {
            escribirLocal(CLAVE_SIN_INSTALAR, '1')
            setOculta(true)
          }}
          className="-mr-2 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-texto-3 active:bg-sup-2"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
    </div>
  )
}
