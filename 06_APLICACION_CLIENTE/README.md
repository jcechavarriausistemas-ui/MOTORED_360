# Aplicación cliente (Python) – MOTORED 360

Aplicación de consola escrita en **Python**, un lenguaje distinto al de los servicios (Node.js), para cumplir el requisito de interoperabilidad (RNF01). Todo el código está en un solo módulo: `codigo_fuente/cliente_motored.py`.

## 1. Lenguaje y versión
- **Python 3.9 o superior** (usa `datetime.fromisoformat` y `zeep` 4.x).
- Los servicios (REST, SOAP y Fachada) están en **Node.js 18 o superior**.

## 2. Requisitos y dependencias
Archivo `codigo_fuente/requirements.txt`:

| Librería | Uso |
|---|---|
| `requests` | Consumo de la API REST (JSON) y de la Fachada |
| `zeep` | Consumo del servicio SOAP: lee el WSDL y envía/recibe XML |

Antes de usar el cliente deben estar **en ejecución**: la base de datos con `03_BASE_DATOS/motored360.sql`, la API REST (`04_API_REST`, puerto 3000), el servicio SOAP (`05_API_SOAP`, puerto 8000) y la Fachada (`08_INTEGRACION`, puerto 4000), todos con el mismo `JWT_SECRET`.

## 3. Configuración
Por defecto el cliente usa las direcciones locales. Si los servicios están en otro lugar, copie `.env.example` a `.env` (o defina variables de entorno):

| Variable | Valor por defecto | Descripción |
|---|---|---|
| `REST_URL` | `http://localhost:3000` | API REST |
| `SOAP_WSDL` | `http://localhost:8000/ws/ventas-mantenimiento?wsdl` | WSDL del servicio SOAP |
| `FACHADA_URL` | `http://localhost:4000` | Capa de integración |
| `TIMEOUT_SEGUNDOS` | `10` | Tiempo máximo de espera por petición |

## 4. Comando exacto para ejecutarlo
Desde la raíz del repositorio:
```bash
cd 06_APLICACION_CLIENTE/codigo_fuente
python3 -m venv .venv
source .venv/bin/activate          # en Windows: .venv\Scripts\activate
pip install -r requirements.txt
python cliente_motored.py
```
Las siguientes veces solo hace falta activar el entorno y ejecutar `python cliente_motored.py`.

## 5. Funcionamiento

### Autenticación
Al iniciar aparece una **pantalla de inicio de sesión** que consume el endpoint de login de la API REST (`POST /api/auth/login`). Con credenciales incorrectas, el cliente muestra el rechazo y vuelve a pedirlas. El token JWT se guarda **solo en memoria** y se descarta al cerrar sesión o salir.

Usuarios de ejemplo (solo desarrollo): `admin@motored360.com`, `vendedor@motored360.com` y `tecnico@motored360.com`, con la clave `123456`.

### Menús por rol
| Rol | Opciones |
|---|---|
| **Administrador** | Catálogo; registrar, editar y eliminar motocicletas (REST); ajustar existencias (REST); CRUD de clientes (REST); listar y crear usuarios (REST); venta integrada (Fachada); venta directa, mantenimiento e historial (SOAP); mantenimiento integrado; eventos de integración |
| **Vendedor** | Catálogo; listar, consultar, registrar y editar clientes (REST); venta integrada (Fachada); venta directa (SOAP) |
| **Técnico** | Catálogo; registrar mantenimiento, consultar historial (SOAP); mantenimiento integrado (Fachada) |

Todos los roles tienen además **Pruebas de seguridad y errores** e **Información de mi sesión**. Los menús solo muestran lo que cada rol puede hacer, pero la autorización real la hacen siempre los servicios.

### Servicios que consume
| Servicio | Protocolo | Operaciones usadas |
|---|---|---|
| API REST | HTTP + JSON | login, motocicletas (GET, POST, PUT, PATCH, DELETE), clientes (GET, POST, PUT, DELETE), usuarios |
| Servicio SOAP | SOAP 1.1 + XML, contrato WSDL | `RegistrarVenta`, `RegistrarMantenimiento` y consulta de historial |
| Fachada | HTTP + JSON | venta integrada, mantenimiento integrado, eventos |

> **Historial de mantenimiento:** el cliente llama a la operación `ConsultarHistorialMantenimiento`. Si el WSDL todavía no la publica, el cliente lo informa con un mensaje claro y no se cierra. Cuando la operación exista, hay que confirmar que su parámetro se llame `idVehiculo` (o ajustar `consultar_historial` en el módulo).

### Envío del token JWT
El cliente lo adjunta automáticamente en cada petición:
- **REST y Fachada:** encabezado HTTP `Authorization: Bearer <token>`.
- **SOAP:** encabezado SOAP `TokenHeader`.

### Manejo de errores
Ningún error cierra la aplicación: se muestra un mensaje claro, sin trazas técnicas, y se vuelve al menú. Si el token expira (401), el cliente avisa y regresa a la pantalla de login.

| Código | Mensaje que ve el usuario |
|---|---|
| HTTP 400 | Los datos enviados no son válidos (con la lista de errores) |
| HTTP 401 | No está autenticado o su sesión expiró |
| HTTP 403 | Su rol no tiene permiso para realizar esta operación |
| HTTP 404 | No se encontró el recurso solicitado |
| HTTP 409 | Conflicto: dato repetido, stock insuficiente o registros asociados |
| HTTP 429 | Demasiados intentos fallidos de inicio de sesión |
| SOAP Fault `ErrorServicio` | Según el código: `TOKEN_AUSENTE`, `TOKEN_INVALIDO`, `ROL_NO_AUTORIZADO`, `IDENTIDAD_NO_COINCIDE` o `DATOS_INVALIDOS` |
| Servicio apagado | Indica la dirección a la que no pudo conectarse |

## 6. Guía para las evidencias (`09_PRUEBAS/evidencias/`)
Capturas de pantalla o video corto de:

| Evidencia | Cómo obtenerla |
|---|---|
| Inicio de sesión rechazado y exitoso | Pantalla de login: primero con una clave incorrecta y luego con la correcta |
| Consulta y creación de motocicletas y clientes (REST) | Como Administrador: catálogo, registrar motocicleta, listar y registrar cliente |
| Venta integrada y orden de mantenimiento (SOAP) | Como Vendedor: venta integrada. Como Técnico: registrar mantenimiento |
| Bloqueo por rol | Como Técnico o Vendedor: menú **Pruebas de seguridad y errores** → opción 1 |
| Bloqueo por falta de existencias | Como Vendedor: **Pruebas de seguridad y errores** → opción 2 |
| Token inválido y recurso inexistente | **Pruebas de seguridad y errores** → opciones 3 y 4 |

## 7. Limitaciones
- Es una aplicación de consola, sin interfaz gráfica.
- El token dura 2 horas; al expirar hay que volver a iniciar sesión.
- La venta directa por SOAP **no descuenta existencias**; para el flujo completo se usa la venta integrada.
- El cliente decodifica el token solo para mostrar `id`, `rol` y expiración; la verificación de la firma la hacen siempre los servicios.
