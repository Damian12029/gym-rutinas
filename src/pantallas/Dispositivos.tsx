import { useEffect, useState } from 'react'
import { Monitor, Smartphone, Tablet } from 'lucide-react'
import { avisar } from '../lib/aviso'
import type { DispositivoConectado } from '../lib/protocolo'
import { desconectar, desconectarDispositivo, listarDispositivos, mensajeDeError, useConectado } from '../lib/sincronizacion'
import { fechaCorta, fechaISO, haceCuanto } from '../lib/util'
import { Boton, Cargando, Confirmar, Encabezado, Pagina, Vacio, useIrA } from '../componentes/ui'

function Icono({ descripcion }: { descripcion: string }) {
  const clase = 'h-5 w-5 shrink-0 text-texto-3'
  if (/^(iPhone|Android)/.test(descripcion)) return <Smartphone className={clase} />
  if (/^iPad/.test(descripcion)) return <Tablet className={clase} />
  return <Monitor className={clase} />
}

interface Grupo {
  clave: string
  titulo: string
  items: DispositivoConectado[]
}

function agrupar(lista: DispositivoConectado[], esProfe: boolean): Grupo[] {
  const grupos = new Map<string, Grupo>()
  for (const d of lista) {
    const clave = d.rol === 'profe' ? 'profe' : (d.alumnoId ?? '')
    const titulo = d.rol === 'profe' || !esProfe ? 'Tus dispositivos' : (d.alumno ?? 'Alumno')
    if (!grupos.has(clave)) grupos.set(clave, { clave, titulo, items: [] })
    grupos.get(clave)!.items.push(d)
  }
  return [...grupos.values()]
}

/** Para cortar un teléfono perdido: deja de ver y de anotar, y borra lo que tenía guardado. */
export default function Dispositivos() {
  const conectado = useConectado()
  const irA = useIrA()
  const [lista, setLista] = useState<DispositivoConectado[] | null>(null)
  const [error, setError] = useState('')
  const [aCortar, setACortar] = useState<DispositivoConectado | null>(null)
  const esProfe = conectado?.yo?.rol === 'profe'

  // Cada vez que cambia, se vuelve a pedir la lista (al entrar, al reintentar y después de desconectar).
  const [vuelta, setVuelta] = useState(0)
  const recargar = () => setVuelta((v) => v + 1)

  useEffect(() => {
    let vigente = true
    listarDispositivos().then(
      (nueva) => {
        if (!vigente) return
        setLista(nueva)
        setError('')
      },
      (e: unknown) => vigente && setError(mensajeDeError(e)),
    )
    return () => {
      vigente = false
    }
  }, [vuelta])

  function textoConfirmacion(d: DispositivoConectado): string {
    if (d.esEste) return esProfe ? 'Este dispositivo deja de sincronizar.' : 'Este dispositivo deja de sincronizar y se borra tu rutina de acá.'
    const de = d.alumno && esProfe ? ` de ${d.alumno}` : ''
    const link = d.alumno && esProfe ? ` Si se perdió el teléfono, hacé también un link nuevo desde la ficha de ${d.alumno}.` : ''
    return `El ${d.descripcion}${de} deja de ver y de anotar, y lo que tiene guardado se borra apenas se conecte a internet.${link}`
  }

  return (
    <>
      <Encabezado titulo={esProfe ? 'Dispositivos conectados' : 'Tus dispositivos'} volverA="/ajustes" />
      <Pagina>
        <p className="mb-4 text-sm text-texto-2">
          {esProfe
            ? 'Si alguien perdió o cambió el teléfono, desconectalo acá.'
            : 'Si perdiste o cambiaste un teléfono, desconectalo acá.'}
        </p>
        {error ? (
          <Vacio titulo="No se pudo cargar la lista" texto={error}>
            <Boton onClick={recargar}>Probar de nuevo</Boton>
          </Vacio>
        ) : !lista ? (
          <Cargando />
        ) : (
          agrupar(lista, esProfe).map((g) => (
            <section key={g.clave} className="mb-5">
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-texto-3">{g.titulo}</h2>
              <ul className="divide-y divide-borde overflow-hidden rounded-2xl border border-borde bg-sup">
                {g.items.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                    <Icono descripcion={d.descripcion} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 font-medium">
                        <span className="truncate">{d.descripcion}</span>
                        {d.esEste && <span className="shrink-0 rounded-full bg-acento-suave px-2 py-0.5 text-xs font-semibold text-acento">Este</span>}
                      </p>
                      <p className="truncate text-xs text-texto-3">
                        Desde el {fechaCorta(fechaISO(new Date(d.conectado)))} · usado {haceCuanto(fechaISO(new Date(d.usado)))}
                      </p>
                    </div>
                    <Boton variante="peligro" className="h-9 shrink-0 px-3 text-sm" onClick={() => setACortar(d)}>
                      Desconectar
                    </Boton>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </Pagina>

      <Confirmar
        abierta={!!aCortar}
        titulo={aCortar?.esEste ? '¿Desconectar este dispositivo?' : `¿Desconectar el ${aCortar?.descripcion ?? ''}?`}
        texto={aCortar ? textoConfirmacion(aCortar) : ''}
        accion="Desconectar"
        onCerrar={() => setACortar(null)}
        onConfirmar={async () => {
          if (!aCortar) return
          try {
            if (aCortar.esEste) {
              await desconectar()
              avisar('Dispositivo desconectado')
              irA('/')
              return
            }
            await desconectarDispositivo(aCortar.id)
            avisar('Desconectado')
            recargar()
          } catch (e) {
            avisar(mensajeDeError(e), 'error')
          }
        }}
      />
    </>
  )
}
