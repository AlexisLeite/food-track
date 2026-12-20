# CalorIA móvil

Contenedor Android/iOS con Expo, React Native y WebView. La interfaz y el backend
siguen siendo los de la web existente. Este directorio tiene dependencias y lockfile
propios: ejecutar todos sus comandos desde `apps/mobile`, sin instalar nada en la raíz.

## Inicio rápido (PowerShell)

```powershell
cd C:\Development\dev\food-track\apps\mobile
npm ci
Copy-Item .env.example .env.local
# Editar .env.local para elegir la URL HTTPS del entorno deseado.
npx expo start --go
```

La URL de ejemplo es producción (`https://caloria.uy`): usar una cuenta de pruebas
o un entorno separado para evitar alterar datos reales. El contenedor exige HTTPS,
sin usuario/contraseña en la URL. Las variables `EXPO_PUBLIC_*` son públicas y se
incluyen en el binario. Nunca copiar aquí el `.env` del servidor.

Expo Go permite una primera comprobación de la WebView si soporta el SDK instalado.
En iPhone, iniciar sesión con la misma cuenta en Expo Go y en la PC (`npx expo login`).
Si la red local bloquea la conexión, usar `npx expo start --go --tunnel`; con sesión
iniciada genera un enlace de túnel de Expo. Mantener la terminal abierta durante la prueba.
Validar permisos, sesiones y distribución con un build propio; Expo Go no reproduce
la configuración nativa de esta app. No ejecutar `npm run web`: la web sigue en la raíz
del repositorio y WebView es el contenedor móvil.

```powershell
npm run typecheck
npm run lint
npx expo-doctor
```

## Comportamiento

- URL configurable mediante `EXPO_PUBLIC_APP_URL`; sin valor válido se muestra una indicación.
- Pantalla de carga, error de navegación/HTTP y reintento.
- Navegación del mismo origen dentro de la app; enlaces externos en el navegador.
- Ventanas nuevas (`target="_blank"`) se abren fuera del contenedor.
- Botón atrás de Android usa el historial de la WebView y sale al llegar al inicio.
- Sesiones y almacenamiento administrados por la propia WebView; el login se hace en ella.
- Permisos declarados para cámara/micrófono y textos de uso para iOS.

No incluye el servidor, PostgreSQL, Python ni Codex CLI dentro del teléfono. La WebView
necesita conectividad al servidor y la navegación de CalorIA sigue en la web.

## Probar la actividad

Instalá un [build de desarrollo](../../docs/apps/empaquetado.md#perfiles-y-artefactos) en un
teléfono y ejecutá `npm run start:dev-client` con la URL de una web que incluya la vista
de conexiones. En CalorIA, abrí **Configuración → Conexiones** y elegí **Conectar**
para autorizar la lectura de pasos y calorías activas. En Android, si
usás Google Fit, [conectalo a Health Connect](https://support.google.com/fit/answer/12830119).
El build se puede instalar desde Android 8. Health Connect está disponible desde Android 9.

Compará ambas métricas en **Actividad de hoy**, junto al resumen diario, con Salud
o Health Connect para el día local del teléfono. El panel aparece con cualquier
perfil de gasto cuando la conexión está activa. Probá conceder un solo permiso,
cerrar y volver a abrir CalorIA y tocar **Actualizar** tras cambiar el acceso en el
sistema. **Sin datos** indica que la métrica no está disponible para leer.
Se consultan calorías activas, que son una métrica distinta de las calorías totales.
La conexión se guarda por cuenta en el teléfono. La app actualiza las métricas al
abrirse, al volver al primer plano y al tocar **Actualizar**. En **Conexiones** podés
desconectarla. La lectura de actividad requiere un build con los permisos de salud.

Para compilar Android localmente en Windows, usá una ruta al Android SDK sin espacios.
Si están definidas `ANDROID_HOME` y `ANDROID_SDK_ROOT`, ambas deben apuntar a esa ruta.
Si Ninja falla por rutas de archivos de más de 260 caracteres, podés generar el build
de desarrollo con EAS.

## Documentación

- [Empaquetado y firma](../../docs/apps/empaquetado.md)
- [Testing y registro de resultados](../../docs/apps/testing.md)

Los identificadores `uy.gim.comida` son una propuesta inicial: confirmar titularidad
y disponibilidad antes del primer build de distribución. Los íconos de Expo incluidos
son temporales y deben reemplazarse antes de publicar. No se ha vinculado ninguna
cuenta de Expo, generado credenciales ni publicado en tiendas.
