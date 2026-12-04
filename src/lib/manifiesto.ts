import { esIOS, estaInstalada } from './instalar'
import { LARGO_CODIGO, normalizarCodigo } from './protocolo'

// En iPhone, la app que se agrega a inicio guarda sus datos aparte de Safari y arranca vacía:
// había que escribir a mano el código del link. El script del principio de index.html arma, en
// Safari, un manifiesto que abre en #/vincular/<código> (el del link, o el que se guarda acá al
// entrar), así desde el ícono alcanza con "Entrar". Si el iPhone no lo toma, la app instalada
// abre en el inicio, como antes.
// Safari lee el manifiesto una sola vez, al cargar la página: cambiarlo después no sirve. Por eso
// lo arma index.html y acá solo se guarda el código para las próximas veces.

const CLAVE_CODIGO = 'gym-rutinas.instalar-con'

/** El código con que entra el ícono si se agrega a inicio ahora; null si abre en el inicio. */
export function codigoDelIcono(): string | null {
  return document.querySelector('link[rel="manifest"][data-codigo]')?.getAttribute('data-codigo') ?? null
}

/** Al entrar desde Safari de iPhone: las próximas veces el ícono entra con este código. */
export function recordarCodigoParaInstalar(texto: string): void {
  if (!esIOS() || estaInstalada()) return
  const codigo = normalizarCodigo(texto)
  if (codigo.length !== LARGO_CODIGO) return
  try {
    localStorage.setItem(CLAVE_CODIGO, codigo)
  } catch {
    // Sin localStorage, vale solo el link de cada visita.
  }
}

/** Al desconectar: que el ícono no vuelva a entrar con ese código. */
export function olvidarCodigoParaInstalar(): void {
  try {
    localStorage.removeItem(CLAVE_CODIGO)
  } catch {
    // Nada guardado que borrar.
  }
}
