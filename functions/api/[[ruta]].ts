// La app y el servidor comparten dirección: lo que llega a /api/... pasa al servidor de
// sincronización (otro Worker de la misma cuenta, sin dirección propia).
interface Env {
  API: Fetcher
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  url.pathname = url.pathname.replace(/^\/api/, '') || '/'
  return env.API.fetch(new Request(url, request))
}
