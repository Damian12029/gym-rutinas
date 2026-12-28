import type { InputHTMLAttributes, KeyboardEvent } from 'react'
import { leerPeso } from '../lib/util'
import { cx } from './ui'

/** Enter en el teclado numérico pasa a la próxima serie, aunque sea del ejercicio siguiente. */
function focoSiguiente(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return
  e.preventDefault()
  const todos = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-peso]'))
  const siguiente = todos[todos.indexOf(e.currentTarget) + 1]
  if (siguiente) siguiente.focus()
  else e.currentTarget.blur()
}

/** Los kilos de una serie. Lo que no es un número queda en rojo. */
export default function CampoPeso({
  ejercicio,
  serie,
  valor,
  onCambiar,
  placeholder = 'kg',
  onFocus,
  onBlur,
}: {
  ejercicio: string
  /** Desde 1. */
  serie: number
  valor: string
  onCambiar: (texto: string) => void
} & Pick<InputHTMLAttributes<HTMLInputElement>, 'placeholder' | 'onFocus' | 'onBlur'>) {
  const invalido = leerPeso(valor) === undefined
  return (
    <label className="block">
      <span className="mb-0.5 block text-center text-[11px] font-medium text-texto-3">Serie {serie}</span>
      <input
        data-peso
        value={valor}
        onChange={(e) => onCambiar(e.target.value)}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={focoSiguiente}
        inputMode="decimal"
        enterKeyHint="next"
        autoComplete="off"
        placeholder={placeholder}
        aria-label={`${ejercicio}, serie ${serie}, kilos`}
        aria-invalid={invalido || undefined}
        className={cx(
          'h-12 w-full rounded-xl border bg-sup-2 text-center text-lg font-semibold tabular-nums text-texto outline-none placeholder:font-normal placeholder:text-texto-3 focus:border-acento focus:bg-sup focus:ring-2 focus:ring-acento/25',
          invalido ? 'border-peligro' : 'border-transparent',
        )}
      />
    </label>
  )
}
