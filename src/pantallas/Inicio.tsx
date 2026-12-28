import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { ChevronRight, Dumbbell, Link2, Plus, Search, Settings, Users } from 'lucide-react'
import { crearAlumno } from '../lib/datos'
import { diaQueLeToca, useAlumnos, useUltimosRegistros } from '../lib/consultas'
import { useHoy } from '../lib/hooks'
import { rutaSesion, useSala } from '../lib/sala'
import { avisarError } from '../lib/aviso'
import { recargarSiSeguro } from '../lib/actualizacion'
import { claveEjercicio, haceCuanto } from '../lib/util'
import { fichaPropia } from '../lib/vista'
import { BarraInferior, Boton, Cargando, Encabezado, Hoja, Pagina, Vacio, claseInput } from '../componentes/ui'
import { IndicadorSinc } from '../componentes/EnLinea'
import { SugerenciaInstalar } from '../componentes/SugerenciaInstalar'
import { AvisoCopia } from '../componentes/AvisoCopia'
import { API, olvidarAvisoDesconectado, useConectado, useYo } from '../lib/sincronizacion'

export default function Inicio() {
  const alumnos = useAlumnos()
  const ultimos = useUltimosRegistros()
  const sala = useSala()
  const hoyISO = useHoy()
  const [busqueda, setBusqueda] = useState('')
  const [nuevoAbierto, setNuevoAbierto] = useState(false)
  const [paraMi, setParaMi] = useState(false)
  const conectado = useConectado()
  const yo = useYo()
  const navigate = useNavigate()

  // Si hay una versión nueva esperando, este es el momento seguro para cargarla.
  useEffect(() => {
    recargarSiSeguro()
  }, [])

  const filtrados = useMemo(() => {
    const q = claveEjercicio(busqueda)
    if (!alumnos || !q) return alumnos
    return alumnos.filter((a) => claveEjercicio(a.nombre).includes(q))
  }, [alumnos, busqueda])

  // El alumno no tiene lista: su inicio es su propia ficha.
  if (yo?.rol === 'alumno' && yo.alumnoId) return <Navigate to={`/alumno/${yo.alumnoId}`} replace />
  // Recién abierta por primera vez, tarda un instante en saberse si está conectada.
  if (!alumnos || !filtrados || (yo === undefined && alumnos.length === 0)) return <Cargando />
  // Sin profe pasa lo mismo: la app abre en sus rutinas.
  const propia = yo === null ? fichaPropia(alumnos) : undefined
  if (propia) return <Navigate to={`/alumno/${propia.id}`} replace />
  /** Recién abierta y sin link: primero, para qué la va a usar. */
  const primeraVez = yo === null && alumnos.length === 0

  return (
    <>
      <Encabezado
        titulo={primeraVez ? 'Rutinas' : 'Alumnos'}
        acciones={
          <>
          <IndicadorSinc />
          <Link
            to="/ajustes"
            aria-label="Ajustes y copia de seguridad"
            className="flex h-11 w-11 items-center justify-center rounded-full text-texto-2 active:bg-sup-2"
          >
            <Settings className="h-5 w-5" />
          </Link>
          </>
        }
      />
      <Pagina conBarraInferior>
        <SugerenciaInstalar hayDatos={alumnos.length > 0} />
        {conectado?.desconectado && !yo && (
          <div className="mb-4 rounded-2xl border border-peligro/30 bg-peligro-suave px-4 py-3 text-sm">
            <p className="font-semibold text-peligro">Este dispositivo se desconectó</p>
            <p className="mt-1 text-texto-2">
              {conectado.desconectado.rol === 'alumno'
                ? 'Se borró tu rutina de acá. Para volver a verla, abrí el link que te mandó tu profe.'
                : 'Se borró lo que tenía guardado acá. Para volver a entrar, pedí un código desde un dispositivo conectado.'}
            </p>
            <div className="mt-2 flex gap-2">
              <Link to="/vincular" className="h-10 rounded-lg px-2 font-semibold leading-10 text-acento active:bg-acento-suave">
                Tengo un código
              </Link>
              <button type="button" onClick={() => void olvidarAvisoDesconectado()} className="h-10 rounded-lg px-2 font-semibold text-texto-2 active:bg-sup-2">
                Entendido
              </button>
            </div>
          </div>
        )}
        {/* Conectado, la copia está en línea: no hace falta insistir con la de archivo. */}
        {yo === null && <AvisoCopia />}

        {primeraVez ? (
          <>
            <h2 className="mb-3 text-base font-semibold">¿Cómo la vas a usar?</h2>
            <div className="space-y-2">
              <Opcion
                icono={<Dumbbell className="h-5 w-5" />}
                titulo="Para mí"
                texto="Cargás tus rutinas, anotás los pesos y ves tu progreso."
                onElegir={() => setParaMi(true)}
              />
              <Opcion
                icono={<Users className="h-5 w-5" />}
                titulo="Soy profe"
                texto="Llevás las rutinas y los pesos de tus alumnos."
                onElegir={() => setNuevoAbierto(true)}
              />
              {API && (
                <Opcion
                  icono={<Link2 className="h-5 w-5" />}
                  titulo="Tengo un código"
                  texto="El de tu profe o el de tu otro teléfono: aparece lo tuyo."
                  onElegir={() => navigate('/vincular')}
                />
              )}
            </div>
            <Link to="/ajustes" className="mt-3 block rounded-xl px-2 py-3 text-center text-sm font-semibold text-acento active:bg-acento-suave">
              ¿Ya la usabas? Restaurá la copia de seguridad
            </Link>
          </>
        ) : alumnos.length === 0 ? (
          <>
            <Vacio titulo="Todavía no hay alumnos" texto="Cargá el primero y después armale la rutina.">
              <Boton onClick={() => setNuevoAbierto(true)}>
                <Plus className="h-5 w-5" /> Agregar alumno
              </Boton>
            </Vacio>
            <Link to="/ajustes" className="mt-1 block rounded-xl px-2 py-3 text-center text-sm font-semibold text-acento active:bg-acento-suave">
              ¿Ya tenías alumnos cargados? Restaurá la copia de seguridad
            </Link>
          </>
        ) : (
          <>
            {alumnos.length > 5 && (
              <div className="relative mb-3">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-texto-3" />
                <input
                  type="search"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar alumno"
                  aria-label="Buscar alumno"
                  className={`${claseInput} pl-10`}
                />
              </div>
            )}
            {filtrados.length === 0 ? (
              <p className="py-8 text-center text-texto-2">Ningún alumno coincide con "{busqueda}".</p>
            ) : (
              <ul className="divide-y divide-borde overflow-hidden rounded-2xl border border-borde bg-sup">
                {filtrados.map((a) => {
                  const activa = a.rutinas.find((r) => r.activa)
                  const ultimo = ultimos?.get(a.id)
                  const enSala = sala?.find((e) => e.alumnoId === a.id)
                  const toca = activa && ultimos ? diaQueLeToca(activa, ultimo, hoyISO, enSala) : undefined
                  const entrenando = !!toca && toca.id === enSala?.diaId
                  // Directo al día que está haciendo (o al que le toca); sin rutina, a la ficha para armarla.
                  const destino = activa && toca ? rutaSesion(a.id, activa.id, toca.id) : `/alumno/${a.id}`
                  return (
                    <li key={a.id}>
                      <Link to={destino} state={{ sala: true }} className="flex items-center gap-3 px-4 py-3 active:bg-sup-2">
                        <Inicial nombre={a.nombre} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-base font-semibold">{a.nombre}</p>
                          {entrenando ? (
                            <p className="flex items-center gap-1.5 truncate text-sm font-medium text-acento">
                              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-acento" />
                              Entrenando · {toca.nombre}
                            </p>
                          ) : (
                            <p className="truncate text-sm text-texto-3">
                              {!activa ? 'Sin rutina: tocá para armarla' : toca ? `Le toca ${toca.nombre}` : activa.nombre}
                              {ultimo && ` · vino ${haceCuanto(ultimo.fecha)}`}
                            </p>
                          )}
                        </div>
                        <ChevronRight className="h-5 w-5 shrink-0 text-texto-3" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </Pagina>

      {alumnos.length > 0 && (
        <BarraInferior>
          <Boton className="flex-1" onClick={() => setNuevoAbierto(true)}>
            <Plus className="h-5 w-5" /> Agregar alumno
          </Boton>
        </BarraInferior>
      )}

      <NuevoAlumno abierto={nuevoAbierto} onCerrar={() => setNuevoAbierto(false)} />
      <NuevoAlumno propia abierto={paraMi} onCerrar={() => setParaMi(false)} />
    </>
  )
}

function Opcion({ icono, titulo, texto, onElegir }: { icono: ReactNode; titulo: string; texto: string; onElegir: () => void }) {
  return (
    <button type="button" onClick={onElegir} className="flex w-full items-center gap-3 rounded-2xl border border-borde bg-sup px-4 py-4 text-left active:bg-sup-2">
      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-acento-suave text-acento">
        {icono}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{titulo}</span>
        <span className="block text-sm text-texto-3">{texto}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-texto-3" />
    </button>
  )
}

function Inicial({ nombre }: { nombre: string }) {
  const letras = nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('')
  return (
    <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-acento-suave text-sm font-bold text-acento">
      {letras || '?'}
    </span>
  )
}

/** `propia`: la ficha es de quien está usando la app, sin profe. */
function NuevoAlumno({ propia = false, abierto, onCerrar }: { propia?: boolean; abierto: boolean; onCerrar: () => void }) {
  const navigate = useNavigate()
  const [nombre, setNombre] = useState('')
  const [guardando, setGuardando] = useState(false)

  async function guardar() {
    if (!nombre.trim()) return
    setGuardando(true)
    try {
      const id = await crearAlumno(nombre, { propia })
      onCerrar()
      navigate(`/alumno/${id}`, { replace: propia })
    } catch (e) {
      avisarError(e)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Hoja abierta={abierto} onCerrar={onCerrar} titulo={propia ? '¿Cómo te llamás?' : 'Nuevo alumno'}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void guardar()
        }}
      >
        <input
          data-autofocus
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          placeholder={propia ? 'Tu nombre' : 'Nombre y apellido'}
          aria-label={propia ? 'Tu nombre' : 'Nombre y apellido'}
          autoCapitalize="words"
          enterKeyHint="done"
          className={claseInput}
        />
        <div className="mt-4 flex gap-2">
          <Boton variante="secundario" className="flex-1" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" className="flex-1" disabled={!nombre.trim()} cargando={guardando}>
            {propia ? 'Empezar' : 'Agregar'}
          </Boton>
        </div>
      </form>
    </Hoja>
  )
}
