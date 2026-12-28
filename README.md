# Rutinas

App web instalable (PWA) para llevar las rutinas del gimnasio y anotar el peso de cada serie desde el celular. La usa un entrenador con sus alumnos, o alguien solo, sin profe.

- **Tres formas de usarla** (`src/lib/vista.ts`): *profe*, con la lista de alumnos; *alumno*, que entra con el link de su profe y ve solo lo suyo; y *para mí*, sin profe, donde la app abre directo en las rutinas propias. La primera vez pregunta cuál. Con un solo alumno cargado y sin conectar, se cambia en Ajustes → Cómo la usás.
- **El alumno edita sus rutinas**: agrega, cambia o saca días y ejercicios en cualquiera, también en las que cargó su profe, que ve los cambios. Puede cargar una nueva: queda en uso y la anterior pasa al historial, desde donde puede volver a usarla. Borrar una rutina entera puede solo si la cargó él; las del profe las borra el profe.
- **Alumnos**, cada uno con sus **rutinas** (una activa, las anteriores quedan guardadas), cada rutina con **días** y cada día con **ejercicios** (series, repeticiones, descanso, indicaciones).
- **Pegar rutina**: se pega el texto tal como se manda por WhatsApp ("Día 1", un ejercicio por renglón) y la app arma días y ejercicios. También se puede copiar una rutina de otro alumno o cargarla a mano.
- **Anotar**: en cada día, un casillero de kilos por serie. Muestra lo de la vez anterior y el récord, avisa cuando hay récord nuevo y se guarda solo.
- **Tocar un alumno abre su día**: el que está haciendo o, si no empezó, el que le toca (el siguiente al último que anotó). Arriba hay pestañas para pasar a otro día; la ficha (progreso, rutinas, datos) está en el ícono de persona.
- **Varios alumnos a la vez**: al anotar el primer peso del día, el alumno queda "en sala". Arriba de la pantalla de anotar hay un botón por alumno (con cuántos ejercicios lleva completos) para pasar de uno a otro con un toque, y cada uno vuelve a la altura donde estaba. "+ Alumno" suma a otro y va directo al día que le toca. En la lista de alumnos figuran como "Entrenando". Salen con "terminó por hoy" o solos después de 3 horas sin anotar.
- **Progreso**: por ejercicio, el peso máximo de cada sesión en un gráfico y la lista de sesiones. Sigue sumando entre rutinas si el ejercicio se llama igual. Tocando una sesión se corrigen los pesos y la nota de esa fecha; si queda vacía, se borra.
- **Compartir la app** (Ajustes): el link sin código, para que otro la use por su cuenta. Es `VITE_DIRECCION`, en `.env.production`.
- **Sin internet**: una vez abierta, funciona offline (service worker). Se actualiza sola al volver al frente con internet; en Ajustes figura la versión y hay un botón para buscar actualización.

## Dónde quedan los datos

Siempre en el teléfono (IndexedDB del navegador), así anda sin internet. Conectado con el link del profe, además se sincroniza con el servidor (`servidor/`: un Worker de Cloudflare con SQLite). Si dos dispositivos cambian algo a la vez, lo anotado se junta serie por serie y las rutinas, rutina por rutina: gana lo último que se tocó (`src/lib/protocolo.ts`).

Sin conectar (por ejemplo, quien la usa sin profe) no hay otra copia que la del teléfono. Por eso existe **Ajustes → Copia de seguridad**: genera un archivo que se puede mandar a WhatsApp, Drive o mail, y **Restaurar** lo vuelve a cargar (en el mismo teléfono o en otro). La app recuerda hacer la copia si pasaron más de 7 días.

Un alumno borrado vuelve al restaurar una copia que lo tenga, tal como estaba en esa copia. Si la app está conectada vuelve en todos los dispositivos, y el teléfono y el link del alumno andan de nuevo.

En iPhone la app instalada (Agregar a inicio) guarda los datos aparte de Safari: conviene instalarla antes de cargar datos.

## Desarrollo

Requiere Node 20 o más nuevo.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # tests del lector de rutinas
npm run build      # genera dist/
npm run preview    # sirve dist/ para probar la PWA
```

Íconos: se generan desde `public/logo.svg` con `npx pwa-assets-generator` (config en `pwa-assets.config.ts`).

## Publicar

Publicada en GitHub Pages: cada push a `main` corre los tests, compila y publica (`.github/workflows/publicar.yml`).

`dist/` es un sitio estático. Sirve cualquier hosting con **HTTPS** (requisito para instalarla y para que funcione offline): GitHub Pages, Netlify, Cloudflare Pages o una carpeta de nginx. Las rutas usan `#/...` y `base: './'`, así que no hace falta configurar reescrituras y puede ir en una subcarpeta.

Stack: React 19 + TypeScript + Vite + Tailwind 4, Dexie (IndexedDB), vite-plugin-pwa.
