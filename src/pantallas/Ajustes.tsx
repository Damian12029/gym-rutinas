import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Copy, Download, RefreshCw, Share2, Smartphone, Upload } from 'lucide-react'
import { db, leerMeta } from '../lib/db'
import { META_ULTIMA_COPIA, archivoDeCopia, armarCopia, leerCopia, marcarCopiaHecha, restaurarCopia, type Copia } from '../lib/copia'
import { pedirPersistencia, usarParaMi } from '../lib/datos'
import { avisar, avisarError } from '../lib/aviso'
import { compartirLink, copiarLink, linkDeLaApp, puedeCompartirLinks } from '../lib/compartir'
import { esIOS, estaInstalada, instalar, usePuedeInstalar } from '../lib/instalar'
import { buscarActualizacion } from '../lib/actualizacion'
import { fechaISO, fechaLarga, haceCuanto } from '../lib/util'
import { fichaPropia, useVista } from '../lib/vista'
import { Boton, Confirmar, Encabezado, Pagina, cx } from '../componentes/ui'
import { EnLineaAjustes } from '../componentes/EnLinea'
import { API, ponerseAlDia, useDiagnostico, useYo } from '../lib/sincronizacion'
import { estadoVentanas, type EstadoVentanas } from '../lib/ventanas'

/**
 * Qué está haciendo la sincronización en este teléfono, cuántas ventanas de la app hay
 * abiertas y cuánto tarda la base en responder. No depende de consultas vivas: se ve aunque
 * la base esté trabada.
 */
function DiagnosticoSinc() {
  const d = useDiagnostico()
  const [lectura, setLectura] = useState<number | null>(null)
  const [esperando, setEsperando] = useState(0)
  const [ventanas, setVentanas] = useState<EstadoVentanas | null>(null)
  useEffect(() => {
    let vigente = true
    const inicio = performance.now()
    db.meta.get('sinc.token').then(
      () => vigente && setLectura(Math.round(performance.now() - inicio)),
      () => vigente && setLectura(-1),
    )
    const mirar = () => {
      setEsperando(Math.round((performance.now() - inicio) / 1000))
      estadoVentanas().then(
        (v) => vigente && setVentanas(v),
        () => {},
      )
    }
    mirar()
    const cada = setInterval(mirar, 2_000)
    return () => {
      vigente = false
      clearInterval(cada)
    }
  }, [])
  const motivos = Object.entries(d.motivos)
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ')
  return (
    <p className="mt-3 break-words text-xs text-texto-3">
      Diagnóstico:{' '}
      {ventanas && `ventanas abiertas ${ventanas.abiertas}${ventanas.activa ? '' : ' (esta en pausa)'}${ventanas.sincronizando ? ', sincronizando' : ''} · `}
      leer la base {lectura === null ? `esperando ${esperando} s` : lectura < 0 ? 'falló' : `${lectura} ms`} · {d.vueltas} viajes desde que se abrió
      la app (bajaron {d.bajadas}, subieron {d.subidas})
      {d.ultima &&
        ` · último a las ${new Date(d.ultima.cuando).toLocaleTimeString('es-AR')}, tardó ${d.ultima.ms} ms, bajó ${d.ultima.bajo}${d.ultima.mas ? ' y faltaba más' : ''}`}
      {motivos && ` · disparos: ${motivos}`}
    </p>
  )
}

/** El link para otra persona. No es el de "Entrar desde la compu u otro teléfono", que abre los datos de uno. */
function CompartirApp({ esProfe }: { esProfe: boolean }) {
  const link = linkDeLaApp()
  const puedeCompartir = puedeCompartirLinks()
  return (
    <>
      <p className="text-sm text-texto-2">
        {esProfe
          ? 'Para otro profe o alguien que la quiera usar por su cuenta: arranca de cero y no ve nada de lo tuyo. A tus alumnos mandásela desde la ficha de cada uno, así les aparece su rutina.'
          : 'Mandale este link a quien quieras: arranca de cero, con sus propias rutinas, y no ve nada de lo tuyo.'}
      </p>
      <p className="mt-3 select-all break-all text-sm font-semibold">{link}</p>
      <div className="mt-4 grid gap-2">
        {puedeCompartir && (
          <Boton onClick={() => void compartirLink(link, 'Una app para llevar tus rutinas del gimnasio y anotar los pesos:')}>
            <Share2 className="h-5 w-5" /> Mandar (WhatsApp, mail...)
          </Boton>
        )}
        <Boton variante={puedeCompartir ? 'secundario' : 'primario'} onClick={() => void copiarLink(link)}>
          <Copy className="h-5 w-5" /> Copiar link
        </Boton>
      </div>
    </>
  )
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-texto-3">{titulo}</h2>
      <div className="rounded-2xl border border-borde bg-sup p-4">{children}</div>
    </section>
  )
}

export default function Ajustes() {
  // Aparte: las cantidades no esperan por `meta`, que es la que usa la sincronización.
  const cantidades = useLiveQuery(async () => {
    const [alumnos, registros] = await Promise.all([db.alumnos.count(), db.registros.count()])
    return { alumnos, registros }
  })
  const primeros = useLiveQuery(() => db.alumnos.limit(2).toArray())
  const unico = primeros?.length === 1 ? primeros[0] : undefined
  const ultimaCopia = useLiveQuery(() => leerMeta(META_ULTIMA_COPIA))
  // persisted() no es de la base: se pregunta aparte, así las cantidades no esperan por él.
  const [persistenteAlAbrir, setPersistenteAlAbrir] = useState<boolean | null>(null)
  useEffect(() => {
    let vigente = true
    const pregunta = navigator.storage?.persisted?.() ?? Promise.resolve(false)
    pregunta.then(
      (v) => vigente && setPersistenteAlAbrir(v),
      () => vigente && setPersistenteAlAbrir(false),
    )
    return () => {
      vigente = false
    }
  }, [])
  const puedeInstalar = usePuedeInstalar()
  const yo = useYo()
  const vista = useVista()
  const suya = vista === 'alumno' || vista === 'solo'
  const archivo = useRef<HTMLInputElement>(null)
  const [aRestaurar, setARestaurar] = useState<Copia | null>(null)
  const [trabajando, setTrabajando] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [persistenteAhora, setPersistenteAhora] = useState(false)
  const persistente = persistenteAhora || persistenteAlAbrir === true
  const sabePersistente = persistenteAhora || persistenteAlAbrir !== null

  const puedeCompartir = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File(['{}'], 'x.txt', { type: 'text/plain' })] })

  async function compartir() {
    setTrabajando(true)
    try {
      const copia = archivoDeCopia(await armarCopia(), 'txt')
      await navigator.share({ files: [copia], title: 'Copia de Rutinas' })
      await marcarCopiaHecha()
      avisar('Copia compartida')
    } catch (e) {
      // Cerrar el menú de compartir no es un error. Si el navegador no deja compartir el archivo, se descarga.
      if (e instanceof DOMException && e.name === 'AbortError') return
      if (e instanceof DOMException && e.name === 'NotAllowedError') {
        await descargar()
        return
      }
      avisarError(e)
    } finally {
      setTrabajando(false)
    }
  }

  async function descargar() {
    setTrabajando(true)
    try {
      const copia = archivoDeCopia(await armarCopia())
      const url = URL.createObjectURL(copia)
      const a = document.createElement('a')
      a.href = url
      a.download = copia.name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      await marcarCopiaHecha()
      avisar('Copia descargada')
    } catch (e) {
      avisarError(e)
    } finally {
      setTrabajando(false)
    }
  }

  async function elegirArchivo(f: File | undefined) {
    if (!f) return
    try {
      setARestaurar(leerCopia(await f.text()))
    } catch (e) {
      avisarError(e)
    } finally {
      if (archivo.current) archivo.current.value = ''
    }
  }

  const instalada = estaInstalada()

  return (
    <>
      <Encabezado titulo="Ajustes" volverA="/" />
      <Pagina>
        {API && (
          <Seccion titulo="En línea">
            <EnLineaAjustes />
          </Seccion>
        )}

        <Seccion titulo="Copia de seguridad">
          <p className="text-sm text-texto-2">
            {yo
              ? 'Lo cargado ya se guarda en línea. Igual podés guardar una copia en tu WhatsApp, Drive o mail.'
              : 'Todo se guarda solo en este teléfono. Si se pierde o se borra el navegador, se pierde todo. Hacé una copia cada tanto y mandala a tu WhatsApp, Drive o mail.'}
          </p>
          <p className="mt-3 text-sm">
            Última copia:{' '}
            <span className="font-semibold">{ultimaCopia ? `${fechaLarga(ultimaCopia)} (${haceCuanto(ultimaCopia)})` : 'nunca'}</span>
          </p>
          <div className="mt-4 grid gap-2">
            {puedeCompartir && (
              <Boton onClick={() => void compartir()} cargando={trabajando}>
                <Share2 className="h-5 w-5" /> Guardar copia (WhatsApp, Drive...)
              </Boton>
            )}
            <Boton variante={puedeCompartir ? 'secundario' : 'primario'} onClick={() => void descargar()} disabled={trabajando}>
              <Download className="h-5 w-5" /> Descargar copia
            </Boton>
          </div>
        </Seccion>

        {yo?.rol !== 'alumno' && (
        <Seccion titulo="Restaurar">
          <p className="text-sm text-texto-2">
            Para pasar los datos a otro teléfono o recuperarlos: elegí el archivo de la copia. Se suma a lo que ya hay; si algo está en los dos lados, queda lo
            más reciente.
          </p>
          <input
            ref={archivo}
            type="file"
            accept=".json,.txt,application/json,text/plain"
            className="hidden"
            onChange={(e) => void elegirArchivo(e.target.files?.[0])}
          />
          <Boton variante="secundario" className="mt-4 w-full" onClick={() => archivo.current?.click()}>
            <Upload className="h-5 w-5" /> Elegir archivo de copia
          </Boton>
        </Seccion>
        )}

        {yo === null && unico && (
          <Seccion titulo="Cómo la usás">
            <div role="radiogroup" aria-label="Cómo la usás" className="grid grid-cols-2 gap-1 rounded-xl bg-sup-2 p-1">
              {([true, false] as const).map((propia) => (
                <button
                  key={String(propia)}
                  type="button"
                  role="radio"
                  aria-checked={!!unico.propia === propia}
                  onClick={() => void usarParaMi(unico.id, propia).catch(avisarError)}
                  className={cx('h-10 rounded-lg text-sm font-semibold', !!unico.propia === propia ? 'bg-sup text-texto shadow-sm' : 'text-texto-2')}
                >
                  {propia ? 'Para mí' : 'Con alumnos'}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-texto-3">
              {unico.propia ? 'La app abre directo en tus rutinas.' : `La app abre en la lista de alumnos. Si ${unico.nombre} sos vos, elegí "Para mí".`}
            </p>
          </Seccion>
        )}

        <Seccion titulo="Compartir la app">
          <CompartirApp esProfe={yo?.rol === 'profe'} />
        </Seccion>

        <Seccion titulo="Instalar en el teléfono">
          {instalada ? (
            <p className="text-sm text-texto-2">La app ya está instalada. Se abre desde el ícono y funciona sin internet.</p>
          ) : puedeInstalar ? (
            <>
              <p className="text-sm text-texto-2">Instalala para abrirla desde un ícono, a pantalla completa y sin internet.</p>
              <Boton className="mt-4 w-full" onClick={() => void instalar().catch(avisarError)}>
                <Smartphone className="h-5 w-5" /> Instalar app
              </Boton>
            </>
          ) : esIOS() ? (
            <p className="text-sm text-texto-2">
              En Safari tocá <span className="font-semibold">Compartir</span> (el cuadrado con la flecha; en iOS 26 está dentro del menú{' '}
              <span className="font-semibold">···</span> de la barra) y después <span className="font-semibold">Agregar a inicio</span>. Instalala antes de
              cargar datos: en iPhone la app instalada guarda sus datos aparte de Safari.
            </p>
          ) : (
            <p className="text-sm text-texto-2">
              Abrí el menú del navegador (los tres puntos) y elegí <span className="font-semibold">Instalar app</span> o{' '}
              <span className="font-semibold">Agregar a la pantalla principal</span>.
            </p>
          )}
        </Seccion>

        <Seccion titulo="Datos">
          <dl className="grid grid-cols-2 gap-y-2 text-sm">
            <dt className="text-texto-2">{suya ? 'Rutinas' : 'Alumnos'}</dt>
            <dd className="text-right font-semibold tabular-nums">{(suya ? unico?.rutinas.length : cantidades?.alumnos) ?? '–'}</dd>
            <dt className="text-texto-2">Ejercicios anotados</dt>
            <dd className="text-right font-semibold tabular-nums">{cantidades?.registros ?? '–'}</dd>
            <dt className="text-texto-2">Protegidos de borrado automático</dt>
            <dd className="text-right font-semibold">{sabePersistente ? (persistente ? 'Sí' : 'No') : '–'}</dd>
          </dl>
          {sabePersistente && !persistente && (
            <Boton
              variante="secundario"
              className="mt-4 w-full text-sm"
              onClick={async () => {
                const ok = await pedirPersistencia(true)
                setPersistenteAhora(ok)
                avisar(ok ? 'Listo: el navegador no los va a borrar solo' : 'El navegador no lo permitió. Instalá la app y hacé copias.', ok ? 'ok' : 'error')
              }}
            >
              Pedir que no se borren
            </Boton>
          )}
        </Seccion>

        <Seccion titulo="Versión">
          <p className="text-sm text-texto-2">
            Instalada: <span className="font-semibold tabular-nums text-texto">{__VERSION__}</span>
          </p>
          <p className="mt-1 text-xs text-texto-3">Se actualiza sola al abrirla con internet. Si sabés que hay una nueva y no aparece, buscala acá.</p>
          {API && <DiagnosticoSinc />}
          <Boton
            variante="secundario"
            className="mt-4 w-full"
            cargando={buscando}
            onClick={async () => {
              setBuscando(true)
              try {
                // Si hay una nueva, la página se recarga sola al terminar de bajarla.
                if (!(await buscarActualizacion())) avisar('Ya tenés la última versión')
              } catch {
                avisar('No se pudo buscar: revisá la conexión a internet', 'error')
              } finally {
                setBuscando(false)
              }
            }}
          >
            <RefreshCw className="h-5 w-5" /> Buscar actualización
          </Boton>
        </Seccion>
      </Pagina>

      <Confirmar
        abierta={!!aRestaurar}
        titulo="¿Restaurar esta copia?"
        texto={
          aRestaurar && (
            <>
              La copia {aRestaurar.exportado && `del ${fechaLarga(fechaISO(new Date(aRestaurar.exportado)))} `}tiene{' '}
              {fichaPropia(aRestaurar.alumnos) ? 'tus rutinas' : `${aRestaurar.alumnos.length} ${aRestaurar.alumnos.length === 1 ? 'alumno' : 'alumnos'}`} y{' '}
              {aRestaurar.registros.length} {aRestaurar.registros.length === 1 ? 'ejercicio anotado' : 'ejercicios anotados'}. Se suma a lo que ya hay.
              {yo?.rol === 'profe' && ' Los alumnos borrados que estén en la copia vuelven en todos los dispositivos.'}
            </>
          )
        }
        accion="Restaurar"
        onCerrar={() => setARestaurar(null)}
        onConfirmar={async () => {
          if (!aRestaurar) return
          try {
            await ponerseAlDia()
            const r = await restaurarCopia(aRestaurar)
            const alumnos = r.alumnosNuevos + r.alumnosActualizados
            const anotaciones = r.registrosNuevos + r.registrosActualizados
            if (alumnos + anotaciones === 0) avisar('No había nada nuevo en la copia')
            else if (fichaPropia(aRestaurar.alumnos)) avisar('Listo: tus rutinas y lo anotado ya están acá')
            else avisar(`Restaurado: ${alumnos} ${alumnos === 1 ? 'alumno' : 'alumnos'} y ${anotaciones} ${anotaciones === 1 ? 'anotación' : 'anotaciones'}`)
          } catch (e) {
            avisarError(e)
          }
        }}
      />
    </>
  )
}
