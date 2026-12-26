import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronRight, ShieldAlert } from 'lucide-react'
import { db, leerMeta } from '../lib/db'
import { META_ULTIMA_COPIA } from '../lib/copia'
import { diasEntre, haceCuanto, hoy } from '../lib/util'

const DIAS_ENTRE_COPIAS = 7

/** Sin conectar, los datos viven solo en este teléfono: recordar la copia cada tanto. */
export function AvisoCopia() {
  const estado = useLiveQuery(async () => {
    const [ultima, registros] = await Promise.all([leerMeta(META_ULTIMA_COPIA), db.registros.count()])
    return { ultima, registros }
  })
  if (!estado || estado.registros === 0) return null
  if (estado.ultima && diasEntre(estado.ultima, hoy()) < DIAS_ENTRE_COPIAS) return null
  return (
    <Link to="/ajustes" className="mb-4 flex items-center gap-3 rounded-2xl bg-acento-suave px-4 py-3 text-sm active:brightness-95">
      <ShieldAlert className="h-5 w-5 shrink-0 text-acento" />
      <span className="flex-1">
        <span className="font-semibold">Hacé una copia de seguridad.</span>{' '}
        {estado.ultima ? `La última fue ${haceCuanto(estado.ultima)}.` : 'Todavía no hiciste ninguna.'}
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-texto-3" />
    </Link>
  )
}
