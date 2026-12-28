import { useState } from 'react'
import { avisarError } from '../lib/aviso'
import { guardarRegistro } from '../lib/datos'
import type { Registro } from '../lib/tipos'
import { leerPeso, pesoATexto } from '../lib/util'
import CampoPeso from './CampoPeso'
import { Boton, Campo, claseInput } from './ui'

/** Corrige lo anotado de un ejercicio en una fecha. Va dentro de una Hoja: se monta con los datos al abrirse. */
export default function CorregirSesion({
  registro,
  series,
  onListo,
  onCancelar,
}: {
  registro: Registro
  /** Casilleros a mostrar. */
  series: number
  /** `borrada`: quedó sin pesos ni nota y se fue del historial. */
  onListo: (borrada: boolean) => void
  onCancelar: () => void
}) {
  const [pesos, setPesos] = useState(() => Array.from({ length: series }, (_, i) => pesoATexto(registro.pesos[i])))
  const [nota, setNota] = useState(registro.nota)
  const [guardando, setGuardando] = useState(false)

  const leidos = pesos.map(leerPeso)
  const hayInvalidos = leidos.some((p) => p === undefined)
  const vacia = leidos.every((p) => p === null) && !nota.trim()

  async function guardar() {
    if (hayInvalidos || guardando) return
    setGuardando(true)
    try {
      // Viaja solo lo que se cambió: si mientras tanto llegó algo de otro dispositivo, no se pisa.
      const cambiados: Record<number, number | null> = {}
      leidos.forEach((p, i) => {
        if (p !== undefined && p !== (registro.pesos[i] ?? null)) cambiados[i] = p
      })
      await guardarRegistro({
        alumnoId: registro.alumnoId,
        // Con el nombre con que se anotó: el ejercicio puede no estar más en ninguna rutina.
        ejercicio: { id: registro.ejercicioId, nombre: registro.nombre, series },
        fecha: registro.fecha,
        cambio: { pesos: cambiados, ...(nota.trim() === registro.nota.trim() ? {} : { nota: nota.trim() }), cuando: Date.now() },
      })
      onListo(vacia)
    } catch (e) {
      avisarError(e)
      setGuardando(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void guardar()
      }}
      className="space-y-4"
    >
      <p className="-mt-3 text-sm text-texto-2">{registro.nombre}</p>
      <div>
        <div className="grid grid-cols-4 gap-2">
          {pesos.map((texto, i) => (
            <CampoPeso
              key={i}
              ejercicio={registro.nombre}
              serie={i + 1}
              valor={texto}
              onCambiar={(nuevo) => setPesos((actuales) => actuales.map((p, j) => (j === i ? nuevo : p)))}
            />
          ))}
        </div>
        {hayInvalidos && <p className="mt-1.5 text-xs font-medium text-peligro">Escribí solo el número, por ejemplo 42,5.</p>}
      </div>
      <Campo etiqueta="Nota">
        <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} className={claseInput} />
      </Campo>
      {vacia && <p className="text-sm text-texto-2">Sin pesos ni nota, esta fecha se borra del progreso.</p>}
      <div className="flex gap-2">
        <Boton variante="secundario" className="flex-1" disabled={guardando} onClick={onCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" variante={vacia ? 'peligro' : 'primario'} className="flex-1" disabled={hayInvalidos} cargando={guardando}>
          {vacia ? 'Borrar' : 'Guardar'}
        </Boton>
      </div>
    </form>
  )
}
