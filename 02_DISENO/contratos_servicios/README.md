# Contratos de servicios

| Archivo | Servicio | Descripción |
|---|---|---|
| `VentasMantenimientoService.wsdl` | SOAP (puerto 8000) | Contrato de `RegistrarVenta` y `RegistrarMantenimiento` |

- Este WSDL es la **fuente única del contrato**: el servidor (`05_API_SOAP/codigo_fuente/server.js`) lo lee desde aquí, y `05_API_SOAP/servicio.wsdl` es una copia idéntica. Si se modifica uno, hay que actualizar el otro.
- La explicación de cada componente está en `05_API_SOAP/explicacion_wsdl.md`.
- El contrato REST (recursos, rutas y JSON) debe documentarse en esta misma carpeta.
