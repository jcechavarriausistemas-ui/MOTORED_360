# Explicación del contrato WSDL (`VentasMantenimientoService`)

El archivo `servicio.wsdl` es idéntico al contrato de `02_DISENO/contratos_servicios/VentasMantenimientoService.wsdl`. Define la interfaz del servicio SOAP de ventas y mantenimiento de MOTORED 360 bajo el espacio de nombres `http://motored360.com/ws/ventas-mantenimiento`. Estilo **document/literal**, SOAP 1.1 sobre HTTP.

## 1. Raíz (`<definitions>`)
- `xmlns="http://schemas.xmlsoap.org/wsdl/"`: namespace WSDL por defecto. Sin él, clientes estrictos (como `zeep` en Python) no reconocen el servicio.
- `targetNamespace` y prefijo `tns`: identifican los elementos propios del servicio.
- Prefijos importados: `soap` (binding SOAP), `xsd` (tipos XML Schema) y `wsdl`.

## 2. Tipos (`<types>` / `xsd:schema`)
| Elemento | Campos | Uso |
|---|---|---|
| `TokenHeader` | `xsd:string` | Encabezado SOAP con el token JWT |
| `ErrorServicio` | `codigo`, `mensaje` | Detalle de los `soap:Fault` |
| `RegistrarVentaRequest` | `idVehiculo`, `idCliente`, `idVendedor` (string), `montoTotal` (decimal), `moneda` (string, por defecto `COP`), `fechaVenta` (dateTime) | Entrada de la venta |
| `RegistrarVentaResponse` | `codigoVenta`, `estado`, `mensaje` | Salida de la venta |
| `RegistrarMantenimientoRequest` | `idVehiculo`, `idTecnico`, `tipoMantenimiento`, `descripcion` (string), `kilometraje` (int), `costo` (decimal), `fechaProgramada` (dateTime) | Entrada del mantenimiento |
| `RegistrarMantenimientoResponse` | `codigoOrden`, `estado`, `mensaje` | Salida del mantenimiento |

## 3. Mensajes (`<message>`)
- `TokenHeaderMessage`: parte `TokenHeader` (el token viaja solo en el encabezado, nunca en el cuerpo).
- `RegistrarVentaInput` / `RegistrarVentaOutput` y `RegistrarMantenimientoInput` / `RegistrarMantenimientoOutput`: cuerpo de cada operación.
- `ErrorServicioMessage`: parte `fault`, con el elemento `ErrorServicio`.

## 4. Interfaz (`<portType name="VentasMantenimientoPortType">`)
- `RegistrarVenta`: recibe `RegistrarVentaInput`, responde `RegistrarVentaOutput` o el fault `ErrorServicio`.
- `RegistrarMantenimiento`: recibe `RegistrarMantenimientoInput`, responde `RegistrarMantenimientoOutput` o el fault `ErrorServicio`.

## 5. Enlace (`<binding name="VentasMantenimientoBinding">`)
- `style="document"`, transporte `http://schemas.xmlsoap.org/soap/http`, `use="literal"`.
- Cada operación declara `soap:header` con `TokenHeaderMessage` (token obligatorio) y un `fault` `ErrorServicio`.
- `soapAction` de cada operación: `http://motored360.com/ws/ventas-mantenimiento/<Operacion>`.

## 6. Servicio (`<service name="VentasMantenimientoService">`)
- Puerto `VentasMantenimientoPort` en `http://localhost:8000/ws/ventas-mantenimiento`.
- El WSDL también se publica en `http://localhost:8000/ws/ventas-mantenimiento?wsdl`.

## 7. Cambios previstos
Las operaciones de consulta (`ConsultarVenta`, `ConsultarHistorialMantenimiento`) y la anulación de venta aún no están en el contrato; se agregarán cuando el equipo defina cómo se integra SOAP con la API REST.
