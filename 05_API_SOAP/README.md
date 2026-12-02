# API SOAP - Ventas y Mantenimiento (Motored360)

Servicio web SOAP encargado de gestionar el registro de ventas de vehiculos y la programacion de ordenes de mantenimiento en Motored360.

## Estructura de la carpeta

- codigo_fuente/: Implementacion en Node.js (server.js, test_soap.js, package.json).
- servicio.wsdl: Contrato WSDL del servicio y documentacion de sus componentes.
- ejemplos_xml/: Peticiones (Request), respuestas (Response) y errores (SOAP Fault) de ejemplo.

## Requisitos previos

- Node.js (v18 o superior)
- MySQL en ejecucion con la base de datos de Motored360
- SoapUI (opcional, para pruebas manuales con el proyecto en 09_PRUEBAS/pruebas_soap/)

## Instalacion y configuracion

1. Instalación
```bash
cd 05_API_SOAP/codigo_fuente
npm install
cp .env.example .env      # en Windows: copy .env.example .env
```
Edita `.env` y define `JWT_SECRET` con **el mismo valor que usa la API REST**. El servicio no arranca si falta.
Ejecución y pruebas
```bash
npm start      # servicio en http://localhost:8000/ws/ventas-mantenimiento
npm test       # en otra terminal; ejecuta las pruebas automáticas
```
WSDL: `http://localhost:8000/ws/ventas-mantenimiento?wsdl`

2. Configurar el archivo .env dentro de 05_API_SOAP/codigo_fuente/ con las credenciales locales:
   PORT=8000
   DB_HOST=localhost
   DB_USER=root
   DB_PASSWORD=tu_password
   DB_NAME=motored360
   JWT_SECRET=tu_clave_secreta

## Ejecucion del servicio

node server.js

El servicio quedara disponible en:
- Endpoint SOAP: http://localhost:8000/ws/ventas-mantenimiento
- WSDL: http://localhost:8000/ws/ventas-mantenimiento?wsdl

## Operaciones disponibles

| Operacion              | Rol autorizado (JWT) | Descripcion                                                                       | Respuesta                                     |
| :--------------------- | :------------------- | :-------------------------------------------------------------------------------- | --------------------------------------------- |
| RegistrarVenta         | VENDEDOR             | Registra una venta de vehiculo y retorna su codigoVenta y estado REGISTRADA.      | `codigoVenta`, estado `REGISTRADA`, `mensaje` |
| RegistrarMantenimiento | TECNICO              | Programa una orden de mantenimiento y retorna su codigoOrden y estado PROGRAMADO. | `codigoOrden`, estado `PROGRAMADO`, `mensaje` |

## Autenticacion y autorizacion

Todas las peticiones requieren incluir un token JWT valido dentro del encabezado SOAP ws:TokenHeader en soapenv:Header. Si el XML esta mal formado, el token es invalido o el rol no corresponde a la operacion, el servicio retorna un soap:Fault.

## Seguridad
- El token JWT (HS256) va en `ws:TokenHeader` dentro de `soapenv:Header`. También se acepta con el prefijo `Bearer `.
- El payload debe incluir `rol` y `id` (igual que el login de la API REST).
- `idVendedor` / `idTecnico` deben coincidir con el `id` del token. Solo `ADMIN` puede registrar a nombre de otro usuario.
- Sin `JWT_SECRET` en el entorno, el servicio no inicia.

## Validación de datos
IDs obligatorios de máximo 20 caracteres; `montoTotal` mayor que 0; `moneda` de 3 letras (por defecto `COP`); `kilometraje` entero mayor o igual a 0; `costo` mayor o igual a 0; fechas en formato ISO 8601.
> Los tipos numéricos los convierte la librería `soap` según el WSDL (por ejemplo, `10.5` en un `xsd:int` llega como `10`). Los clientes deben respetar los tipos del contrato.

## Errores (`soap:Fault`)
Todos devuelven `ErrorServicio` en `detail` con estos códigos:
| `codigo` | Cuándo |
|---|---|
| `TOKEN_AUSENTE` | No viene `TokenHeader` |
| `TOKEN_INVALIDO` | Firma incorrecta, token expirado o mal formado |
| `ROL_NO_AUTORIZADO` | El token no trae `rol` o el rol no puede usar la operación |
| `IDENTIDAD_NO_COINCIDE` | `idVendedor` / `idTecnico` distinto del usuario del token |
| `DATOS_INVALIDOS` | Falta un campo o tiene un valor no permitido |
| `ERROR_INTERNO` | Fallo inesperado (`faultcode` = `Server`) |

Ejemplos reales en `ejemplos_xml/`.

## Ejemplo de cliente (Python)
```python
import jwt, time, datetime as dt           # pip install zeep pyjwt
from zeep import Client

token = jwt.encode({"id": "VND-01", "rol": "VENDEDOR", "exp": int(time.time()) + 3600},
                   "TU_JWT_SECRET", algorithm="HS256")
c = Client("http://localhost:8000/ws/ventas-mantenimiento?wsdl")
print(c.service.RegistrarVenta(
    idVehiculo="MOT-01", idCliente="CLI-01", idVendedor="VND-01",
    montoTotal=85000000, moneda="COP", fechaVenta=dt.datetime.now(dt.timezone.utc),
    _soapheaders={"TokenHeader": token}))
```

## Estado y pendientes
- Las operaciones validan token, rol y datos, pero **todavía no consultan ni guardan en MySQL**: los códigos `VTA-…` y `MNT-…` se generan en memoria.
- Pendiente de integración: verificar que la moto y el cliente existen, guardar en las tablas `ventas` y `mantenimientos`, descontar stock (`PATCH /api/motocicletas/:id/stock`) y agregar operaciones de consulta y anulación.
