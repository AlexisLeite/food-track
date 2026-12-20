# Cobertura de pruebas

La cobertura global de líneas de la aplicación web y el servidor debe mantenerse siempre por encima del 85 %. Un resultado de 85,00 % es insuficiente.

Antes de dar por terminado un cambio, ejecutá `npm run test:coverage` desde la raíz del repositorio. Si falla alguna prueba o la cobertura queda en 85 % o menos, corregí los fallos y agregá pruebas de los comportamientos que falten. Repetí la verificación hasta que pase sin reducir el umbral ni excluir código para mejorar el porcentaje.
