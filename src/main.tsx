import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'
import { escucharInstalacion } from './lib/instalar'
import { marcarVersionNueva, vigilarActualizaciones } from './lib/actualizacion'
import { iniciarSincronizacion } from './lib/sincronizacion'
import { vigilarVentanas } from './lib/ventanas'

// Primero: si la app está abierta en otra ventana, esta no puede trabarle la base.
vigilarVentanas()
escucharInstalacion()
// Guarda la app en el teléfono para que abra sin internet y se actualice sola.
registerSW({ immediate: true, onNeedReload: marcarVersionNueva, onRegisteredSW: (_url, r) => vigilarActualizaciones(r) })
// Si el dispositivo está conectado, sube lo pendiente y baja lo nuevo (sin internet, espera).
iniciarSincronizacion()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
