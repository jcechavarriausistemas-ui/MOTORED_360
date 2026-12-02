# Explicación del contrato WSDL (`VentasMantenimientoService`)

El archivo `servicio.wsdl` es idéntico al contrato de `02_DISENO/contratos_servicios/VentasMantenimientoService.wsdl`. Define la interfaz del servicio SOAP de ventas y mantenimiento de MOTORED 360 bajo el espacio de nombres `http://motored360.com/ws/ventas-mantenimiento`. Estilo **document/literal**, SOAP 1.1 sobre HTTP.

## 1. Raíz (`<definitions>`)
- `xmlns="http://schemas.xmlsoap.org/wsdl/"`: namespace WSDL por defecto. Sin él, clientes estrictos (como `zeep` en Python) no reconocen el servicio.
- `targetNamespace` y prefijo `tns`: identifican los elementos propios del servicio.
- Prefijos importados: `soap` (binding SOAP), `xsd` (tipos XML Schema) y `wsdl`.
- **targetNamespace:** `http://motored360.com/ws/ventas-mantenimiento`, identifica de forma unica los elementos y tipos propios del servicio.
- **Namespaces importados:** `soap` (`http://schemas.xmlsoap.org/wsdl/soap/`), `xsd` (`http://www.w3.org/2001/XMLSchema`) y `wsdl` (`http://schemas.xmlsoap.org/wsdl/`).

## 2. Tipos (`<types>` / `xsd:schema`)
| Elemento | Campos | Uso |
|---|---|---|
| `TokenHeader` | `xsd:string` | Encabezado SOAP con el token JWT |
| `ErrorServicio` | `codigo`, `mensaje` | Detalle de los `soap:Fault` |
| `RegistrarVentaRequest` | `idVehiculo`, `idCliente`, `idVendedor` (string), `montoTotal` (decimal), `moneda` (string, por defecto `COP`), `fechaVenta` (dateTime) | Entrada de la venta |
| `RegistrarVentaResponse` | `codigoVenta`, `estado`, `mensaje` | Salida de la venta |
| `RegistrarMantenimientoRequest` | `idVehiculo`, `idTecnico`, `tipoMantenimiento`, `descripcion` (string), `kilometraje` (int), `costo` (decimal), `fechaProgramada` (dateTime) | Entrada del mantenimiento |
| `RegistrarMantenimientoResponse` | `codigoOrden`, `estado`, `mensaje` | Salida del mantenimiento |

Contiene el esquema XML (`<xsd:schema>`) que valida la estructura y tipos de dato de entrada y salida:
- **`TokenHeader` (`xsd:string`):** Encabezado SOAP obligatorio para transportar el token JWT de autenticacion y autorizacion.
- **`RegistrarVentaRequest` / `RegistrarVentaResponse`:** Define los campos requeridos para registrar una venta (`idVehiculo`, `idCliente`, `idVendedor`, `precioFinal`, `metodoPago`) y la respuesta (`codigoVenta`, `estado`, `mensaje`).
- **`RegistrarMantenimientoRequest` / `RegistrarMantenimientoResponse`:** Define los campos para programar una orden tecnica (`idVehiculo`, `idTecnico`, `tipoMantenimiento`, `descripcion`, `kilometraje`, `costo`, `fechaProgramada`) y la respuesta (`codigoOrden`, `estado`, `mensaje`).
- **`ServiceFault`:** Estructura estandar para reportar errores de negocio, XML mal formado o fallos de autorizacion (`codigoError`, `detalle`).

## 3. Mensajes (`<wsdl:message>`)
Agrupa los elementos definidos en `<wsdl:types>` en mensajes logicos intercambiados entre cliente y servidor:
- `AuthHeaderMessage`: Referencia al elemento `TokenHeader`.
- `RegistrarVentaInput` / `RegistrarVentaOutput`: Mensajes de entrada y salida para el registro de ventas.
- `RegistrarMantenimientoInput` / `RegistrarMantenimientoOutput`: Mensajes de entrada y salida para el registro de mantenimientos.
- `ServiceFaultMessage`: Mensaje de fallo SOAP (`soap:Fault`).

## 4. Interfaz / Puerto (`<wsdl:portType name="VentasMantenimientoPortType">`)
Define las operaciones abstractas expuestas por el servicio (equivalente a una interfaz):
- **`RegistrarVenta`:** Recibe `RegistrarVentaInput`, responde `RegistrarVentaOutput` o lanza `ServiceFaultMessage`.
- **`RegistrarMantenimiento`:** Recibe `RegistrarMantenimientoInput`, responde `RegistrarMantenimientoOutput` o lanza `ServiceFaultMessage`.

## 5. Enlace de protocolo (`<wsdl:binding name="VentasMantenimientoBinding">`)
Concreta como se transmiten las operaciones del `portType` sobre la red:
- **Estilo y transporte:** `style="document"` sobre `http://schemas.xmlsoap.org/soap/http` (SOAP 1.1 sobre HTTP).
- **Encabezado obligatorio:** Mediante `<soap:header message="tns:AuthHeaderMessage" part="token" use="literal"/>`, exige el envio del token JWT en cada peticion.
- **Codificacion:** `use="literal"` tanto en `<wsdl:input>` como en `<wsdl:output>`.

## 6. Servicio y punto de acceso (`<wsdl:service name="VentasMantenimientoService">`)
Expone el puerto concreto `VentasMantenimientoPort` y su direccion fisica (`<soap:address>`):
- **Endpoint local:** `http://localhost:8000/ws/ventas-mantenimiento`
- **Consulta del contrato:** `http://localhost:8000/ws/ventas-mantenimiento?wsdl`