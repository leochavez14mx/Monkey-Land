# Monkey Monster

Juego web 3D para computadora, celular y visores VR. El servidor sirve Monkey Monster; el multijugador usa PeerJS.

Monkey Monster se sirve desde la página principal y también está disponible en `/monkey-monster`.

## Probar en local

Requiere Node.js 22 o posterior.

```sh
npm ci
npm start
```

Abre `http://localhost:3000` y comparte el mismo código de sala para jugar con amigos. Los navegadores deben permitir el acceso al micrófono para usar voz.

## Desplegar en Render

El repositorio incluye `render.yaml` como configuración de Render Blueprint:

1. En Render, crea un **Blueprint** y conecta este repositorio.
2. Confirma el servicio `monkey-land` descrito en `render.yaml` y espera a que quede **Live**.
3. Comparte la URL HTTPS del servicio. Tus amigos deben abrir esa misma URL y usar el mismo código de sala.

El plan gratuito puede tardar un poco en despertar tras un periodo sin actividad. La voz usa WebRTC; algunas redes restrictivas pueden impedir conexiones de voz aunque el juego funcione.

## Pruebas

```sh
npm test
```
