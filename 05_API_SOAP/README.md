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

1. Ingresar a la carpeta del codigo fuente e instalar dependencias:
   cd 05_API_SOAP/codigo_fuente
   npm install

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

| Operacion | Rol autorizado (JWT) | Descripcion |
| :--- | :--- | :--- |
| RegistrarVenta | VENDEDOR | Registra una venta de vehiculo y retorna su codigoVenta y estado REGISTRADA. |
| RegistrarMantenimiento | TECNICO | Programa una orden de mantenimiento y retorna su codigoOrden y estado PROGRAMADO. |

## Autenticacion y autorizacion

Todas las peticiones requieren incluir un token JWT valido dentro del encabezado SOAP ws:TokenHeader en soapenv:Header. Si el XML esta mal formado, el token es invalido o el rol no corresponde a la operacion, el servicio retorna un soap:Fault.
