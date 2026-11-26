import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom'
import { Avisos, NoEncontrado, abrirRutas } from './componentes/ui'
import Inicio from './pantallas/Inicio'
import AlumnoPage from './pantallas/AlumnoPage'
import SesionPage from './pantallas/SesionPage'
import RutinaEditor from './pantallas/RutinaEditor'
import NuevaRutina from './pantallas/NuevaRutina'
import { ProgresoAlumno, ProgresoEjercicio } from './pantallas/ProgresoPage'
import Ajustes from './pantallas/Ajustes'
import Vincular from './pantallas/Vincular'
import Dispositivos from './pantallas/Dispositivos'
import Recuperar from './pantallas/Recuperar'
import { useEsAlumno } from './lib/sincronizacion'
import { registrarNavegacion, tomarAlVolver } from './lib/navegacion'

/**
 * Pantalla nueva: arriba. Al volver atrás: donde había quedado (p. ej. la lista de
 * alumnos a mitad de camino). La pantalla que vuelve primero muestra "Cargando", así
 * que se espera a que tenga alto suficiente antes de mover el scroll.
 */
function Scroll() {
  const location = useLocation()
  const tipo = useNavigationType()
  const posiciones = useRef(new Map<string, number>())
  // Por ruta, para volver a la altura de cada alumno al pasar de uno a otro en la sala.
  const porRuta = useRef(new Map<string, number>())
  const actual = useRef({ key: location.key, ruta: location.pathname })
  actual.current = { key: location.key, ruta: location.pathname }

  useLayoutEffect(() => {
    registrarNavegacion(tipo, location.key, location.pathname)
  }, [tipo, location.key, location.pathname])

  useEffect(() => {
    history.scrollRestoration = 'manual'
    const guardar = () => {
      posiciones.current.set(actual.current.key, window.scrollY)
      porRuta.current.set(actual.current.ruta, window.scrollY)
    }
    window.addEventListener('scroll', guardar, { passive: true })
    return () => window.removeEventListener('scroll', guardar)
  }, [])

  // Se lee al dibujar, antes de que la pantalla corta que vuelve recorte el scroll y
  // ese recorte se guarde encima de la posición buena.
  const deSala = (location.state as { sala?: boolean } | null)?.sala === true
  const destino = useMemo(
    () => (tipo === 'POP' ? (posiciones.current.get(location.key) ?? 0) : deSala ? (porRuta.current.get(location.pathname) ?? 0) : 0),
    [location.key, location.pathname, tipo, deSala],
  )

  useEffect(() => {
    if (destino === 0) {
      window.scrollTo(0, 0)
      return
    }
    const inicio = performance.now()
    let cuadro = 0
    const intentar = () => {
      const alcanza = document.documentElement.scrollHeight - window.innerHeight >= destino
      if (alcanza || performance.now() - inicio > 1000) window.scrollTo(0, destino)
      else cuadro = requestAnimationFrame(intentar)
    }
    intentar()
    return () => cancelAnimationFrame(cuadro)
  }, [destino, location.key])

  return null
}

// Termina un `useReemplazarPila`: llegado el "atrás", abre las pantallas que quedaron pendientes.
function AlVolver() {
  const location = useLocation()
  const tipo = useNavigationType()
  const navigate = useNavigate()
  useEffect(() => {
    if (tipo !== 'POP') return
    const rutas = tomarAlVolver()
    if (rutas) abrirRutas(navigate, rutas)
  }, [location.key, tipo, navigate])
  return null
}

// Al pasar de un alumno a otro se monta una pantalla nueva: nada del anterior queda colgado.
function SesionPorAlumno() {
  const { alumnoId, diaId } = useParams()
  return <SesionPage key={`${alumnoId}|${diaId}`} />
}

// Las rutinas las arma el profe: el alumno que llega a un editor vuelve a su ficha.
function SoloProfe({ children }: { children: ReactNode }) {
  const esAlumno = useEsAlumno()
  const { alumnoId } = useParams()
  return esAlumno ? <Navigate to={`/alumno/${alumnoId}`} replace /> : children
}

// HashRouter: la app es estática y se puede alojar en cualquier lado (GitHub Pages,
// una carpeta de nginx) sin configurar reescrituras de rutas.
export default function App() {
  return (
    <HashRouter>
      <Scroll />
      <AlVolver />
      <Routes>
        <Route path="/" element={<Inicio />} />
        <Route path="/alumno/:alumnoId" element={<AlumnoPage />} />
        <Route path="/alumno/:alumnoId/dia/:rutinaId/:diaId" element={<SesionPorAlumno />} />
        <Route path="/alumno/:alumnoId/rutina/:rutinaId" element={<SoloProfe><RutinaEditor /></SoloProfe>} />
        <Route path="/alumno/:alumnoId/nueva-rutina" element={<SoloProfe><NuevaRutina /></SoloProfe>} />
        <Route path="/alumno/:alumnoId/progreso" element={<ProgresoAlumno />} />
        <Route path="/alumno/:alumnoId/progreso/:clave" element={<ProgresoEjercicio />} />
        <Route path="/ajustes" element={<Ajustes />} />
        <Route path="/vincular" element={<Vincular />} />
        <Route path="/vincular/:codigo" element={<Vincular />} />
        <Route path="/dispositivos" element={<Dispositivos />} />
        <Route path="/recuperar" element={<Recuperar />} />
        <Route path="*" element={<NoEncontrado texto="Esa pantalla no existe." />} />
      </Routes>
      <Avisos />
    </HashRouter>
  )
}
