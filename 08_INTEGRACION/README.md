# Capa de Integración – MOTORED 360 (`08_INTEGRACION`)

Implementación de los patrones de integración, orquestación y coreografía de servicios para **MOTORED 360** (RA3), unificando el consumo de la **API REST** (`04_API_REST`, puerto `3000`) y el **Servicio SOAP** (`05_API_SOAP`, puerto `8000`).

---

## 1. Arquitectura y patrones aplicados

| Patrón | Ubicación | Función en MOTORED 360 | Justificación técnica |
|---|---|---|---|
| **Patrón Fachada** | `patron_fachada/` | Expone una interfaz REST/JSON única (`http://localhost:4000`) para que la aplicación cliente (`06_APLICACION_CLIENTE`) consulte catálogo/clientes y ejecute ventas o mantenimientos integrados sin conocer las URLs ni protocolos internos. | Reduce el acoplamiento con el cliente: el compañero encargado del cliente solo consume JSON + `Bearer <JWT>` desde un único punto de entrada. |
| **Patrón Adaptador** | `patron_adaptador/soapAdapter.js` | Traduce peticiones JSON + JWT hacia sobres **SOAP 1.1 XML** con cabecera `<ws:TokenHeader>` (escapando caracteres XML) y convierte respuestas XML o `<soap:Fault>` (`ErrorServicio`) a JSON con códigos HTTP equivalentes. | Permite que un cliente o capa REST consuma operaciones SOAP/WSDL (`RegistrarVenta`, `RegistrarMantenimiento`) sin construir XML manualmente. |
| **Orquestación** | `orquestacion/orquestadorVentas.js` | Coordina paso a paso el flujo síncrono de venta (`Secuencia deVenta Orquestada.png`): valida cliente, motocicleta, stock, monto e identidad -> reserva (descuenta) el stock en REST -> registra la venta en SOAP -> si SOAP falla, **restituye el stock** (compensación). | El orden está pensado para poder compensar: el stock se reserva antes de confirmar la venta, y si la venta falla se devuelve. La validación previa es compartida con la coreografía (`orquestacion/validacionVenta.js`). |
| **Coreografía** | `orquestacion/coreografiaEventos.js` | Bus de eventos (`BusEventosMotored360`) basado en `EventEmitter` (`Coreografia de Eventos.png`): tras validar y registrar la venta se publica `VentaConfirmada` y los servicios suscritos reaccionan asíncronamente (`InventarioActualizado`, `RevisionProgramada`). La respuesta refleja el resultado real de las reacciones. | Desacopla reacciones secundarias (inventario y primera revisión de garantía). Los tokens JWT no viajan en los eventos. |

Diagramas de referencia en `08_INTEGRACION/diagramas/`:
- `Secuencia deVenta Orquestada.png`
- `Coreografia de Eventos.png`

---

## 2. Manejo de errores e inconsistencias (RA3)

1. **Validación previa común (orquestación y coreografía):** antes de tocar inventario o SOAP se valida, solo con lecturas: cliente (`404 CLIENTE_NO_ENCONTRADO`), motocicleta (`404 VEHICULO_NO_ENCONTRADO`), stock (`409 STOCK_INSUFICIENTE`), `idVendedor` igual al usuario del token salvo `ADMIN` (`403 IDENTIDAD_NO_COINCIDE`) y monto (`400 MONTO_INVALIDO`). **El precio siempre lo define el inventario**: `montoTotal` es opcional y, si se envía, debe coincidir con `precio * cantidad`.
2. **Venta orquestada y compensación:** el orden es validar -> **reservar stock (REST)** -> **registrar venta (SOAP)**. Si SOAP devuelve `soap:Fault` (`TOKEN_AUSENTE`/`TOKEN_INVALIDO` -> `401`, `ROL_NO_AUTORIZADO`/`IDENTIDAD_NO_COINCIDE` -> `403`, `DATOS_INVALIDOS` -> `400`), el orquestador **restituye el stock** y devuelve el error original con `detalles.stockRestituido: true`.
3. **Fallo de la compensación:** si SOAP falla y además no se puede restituir el stock, responde `502 INCONSISTENCIA_INVENTARIO` con `requiereCompensacionManual: true`, `idVehiculo` y `cantidadPendienteRestituir` para que alguien lo corrija.
4. **Coreografía:** valida igual que la orquestación antes de confirmar la venta. Después publica `VentaConfirmada` y espera las reacciones. Si el inventario falla responde `502 INCONSISTENCIA_INVENTARIO` (`requiereCompensacion: true`, `codigoVenta`) y publica `VentaRequiereCompensacion`; si no responde a tiempo, `504 REACCION_INVENTARIO_SIN_RESPUESTA`. Si la revisión de garantía no se programa (por ejemplo, no se envió `idTecnico`), la venta sigue siendo `201` con `advertencias`.
5. **Seguridad:** todas las entradas XML pasan por `escaparXml()`; ningún error expone trazas ni secretos; el JWT se propaga hacia REST (`Authorization: Bearer`) y SOAP (`<ws:TokenHeader>`). Los tokens **no se guardan en los eventos** (se pasan a los suscriptores como contexto no persistente), así que `GET /api/integracion/eventos` no los expone.
6. **Limitaciones conocidas:** el bus de eventos vive en memoria (se pierde al reiniciar); la tabla `ventas` no se llena hasta que el servicio SOAP persista en MySQL; el descuento de stock de la API REST no es atómico, así que dos ventas simultáneas de la última unidad podrían pasar ambas.

---

## 3. Requisitos y ejecución

La capa de integración no tiene dependencias npm propias (usa Node.js 18+ nativo). **Las pruebas sí necesitan las dependencias del servicio SOAP**, porque lo levantan como proceso hijo:

```bash
cd 05_API_SOAP/codigo_fuente && npm install      # una sola vez
cd ../../08_INTEGRACION
cp .env.example .env   # opcional si deseas cambiar puertos o URLs
npm start              # levanta la Fachada en http://localhost:4000
```

**Pruebas con mock de REST** (levanta un REST simulado + el servicio SOAP real + la Fachada; no necesita base de datos):

```bash
npm test
```

**Pruebas contra la pila real** (sin mocks). Deben estar corriendo MySQL/MariaDB con `03_BASE_DATOS/motored360.sql`, la API REST (`3000`), la API SOAP (`8000`) y la Fachada (`4000`), todas con el mismo `JWT_SECRET`:

```bash
npm run test:real      # variables opcionales: FACHADA_URL, TEST_PASSWORD, TEST_EMAIL_*
```
> Estas pruebas registran ventas reales y descuentan stock de `VEH-02`; vuelve a cargar el SQL para reiniciar los datos.

---

## 4. Contrato de endpoints para la aplicación cliente (`06_APLICACION_CLIENTE`)

URL base por defecto: `http://localhost:4000`

| Método y ruta | Auth JWT | Descripción |
|---|---|---|
| `GET /health` | No | Estado de la capa de integración y URLs de subsistemas |
| `POST /api/integracion/login` | No | Inicia sesión vía API REST (`{ email, password }`) y devuelve `{ token, usuario }` |
| `GET /api/integracion/catalogo` | Opcional | Lista motocicletas disponibles desde la API REST |
| `GET /api/integracion/catalogo/:id` | Opcional | Consulta detalle y stock de una motocicleta |
| `GET /api/integracion/clientes` | Sí (`ADMIN`, `VENDEDOR`) | Lista clientes desde la API REST |
| `GET /api/integracion/clientes/:id` | Sí (`ADMIN`, `VENDEDOR`) | Consulta un cliente por ID |
| `POST /ventas-integradas` *(alias: `/api/integracion/ventas`)* | Sí (`ADMIN`, `VENDEDOR`) | Ejecuta la **venta orquestada** completa (REST + Adaptador/SOAP + descuento de stock REST) |
| `POST /mantenimientos-integrados` *(alias: `/api/integracion/mantenimientos`)* | Sí (`ADMIN`, `TECNICO`) | Valida vehículo en REST y programa mantenimiento en SOAP vía Adaptador |
| `POST /api/integracion/coreografia/venta` | Sí (`ADMIN`, `VENDEDOR`) | Ejecuta la **coreografía** basada en eventos (`VentaConfirmada`). Acepta el mismo cuerpo que la venta orquestada y opcionalmente `idTecnico` para agendar la primera revisión. Devuelve `estado: "CONFIRMADA"` y `advertencias` |
| `GET /api/integracion/eventos` | Sí | Consulta los últimos eventos registrados en el bus de eventos |

### Ejemplo `POST /ventas-integradas`

**Headers:**
```http
Authorization: Bearer <TOKEN_JWT>
Content-Type: application/json
```

**Request JSON:**
```json
{
  "idCliente": "CLI-01",
  "idVehiculo": "VEH-01",
  "cantidad": 1,
  "moneda": "COP"
}
```
*(Opcionalmente se pueden enviar `idVendedor`, `montoTotal` y `fechaVenta`: `idVendedor` debe coincidir con el `id` del JWT (salvo `ADMIN`) y se toma de ahí si se omite; `montoTotal` se calcula siempre como `precio * cantidad` del inventario y, si se envía, debe coincidir).*

**Response `201 Created`:**
```json
{
  "mensaje": "Venta orquestada completada e inventario actualizado",
  "venta": {
    "codigoVenta": "VTA-...",
    "estado": "REGISTRADA",
    "mensaje": "Venta registrada para el vehiculo VEH-01",
    "idVehiculo": "VEH-01",
    "idCliente": "CLI-01",
    "idVendedor": "VND-01",
    "cantidad": 1,
    "montoTotal": 28500000,
    "moneda": "COP"
  },
  "inventarioActualizado": {
    "id": "VEH-01",
    "stock": 4,
    "disponible": 1
  },
  "pasos": [
    { "paso": 1, "servicio": "REST", "accion": "GET /api/clientes/:id", "estado": "OK" },
    { "paso": 2, "servicio": "REST", "accion": "GET /api/motocicletas/:id", "estado": "OK" },
    { "paso": 3, "servicio": "REST", "accion": "PATCH /api/motocicletas/:id/stock", "estado": "OK" },
    { "paso": 4, "servicio": "SOAP (via Adaptador)", "accion": "RegistrarVenta", "estado": "OK" }
  ]
}
```
