import { avisar } from './aviso'

/**
 * El link de la app sola, sin código: el que lo abre arranca de cero, con sus datos. Al publicar es
 * siempre la dirección pública (la copia de GitHub Pages también comparte esa).
 */
export function linkDeLaApp(): string {
  return (import.meta.env.VITE_DIRECCION as string | undefined) || new URL('./', location.href).href
}

export function puedeCompartirLinks(): boolean {
  return typeof navigator.share === 'function'
}

export async function copiarLink(link: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(link)
    avisar('Link copiado')
  } catch {
    avisar('No se pudo copiar: mantené apretado el link y copialo a mano', 'error')
  }
}

/** Abre el menú de compartir del teléfono; si no se puede, copia el link. */
export async function compartirLink(link: string, texto: string): Promise<void> {
  try {
    await navigator.share({ title: 'Rutinas', text: texto, url: link })
  } catch (e) {
    // Cerrar el menú sin elegir nada no es un error.
    if (e instanceof DOMException && e.name === 'AbortError') return
    await copiarLink(link)
  }
}
