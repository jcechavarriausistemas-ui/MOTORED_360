# MOTORED 360

Plataforma interoperable para la gestión comercial y posventa de motocicletas. Proyecto final integrador de **Servicios Web** (INTEP).

MOTORED 360 expone sus funciones como servicios web (**REST** y **SOAP**) protegidos con **JWT y roles**, los une con una capa de **integración** (fachada, adaptador, orquestación y coreografía) y se consume desde una **aplicación cliente en Python**.

![Arquitectura SOA de MOTORED 360](01_ANALISIS/ArquitecturaSOA.png)

## Componentes

| Componente | Tecnología | Puerto | Carpeta |
|---|---|---|---|
| API REST (motocicletas, clientes, usuarios, autenticación) | Node.js + Express | 3000 | [`04_API_REST`](04_API_REST/README.md) |
| Servicio SOAP (ventas, mantenimientos, historial) | Node.js + `soap` | 8000 | [`05_API_SOAP`](05_API_SOAP/README.md) |
| Fachada e integración (orquestación y coreografía) | Node.js | 4000 | [`08_INTEGRACION`](08_INTEGRACION/README.md) |
| Aplicación cliente | **Python** (consola) | n/a | [`06_APLICACION_CLIENTE`](06_APLICACION_CLIENTE/README.md) |
| Base de datos | MySQL / MariaDB (`motored360`) | 3306 | [`03_BASE_DATOS`](03_BASE_DATOS/motored360.sql) |

Los roles del sistema son **ADMIN**, **VENDEDOR** y **TECNICO**. La autenticación usa tokens JWT (HS256, válidos 2 horas) que viajan en el encabezado `Authorization` (REST y fachada) o en el encabezado SOAP `TokenHeader`.

## Requisitos

- **Node.js 18 o superior** y npm.
- **MySQL o MariaDB**, con un usuario propio (no `root`) con permisos sobre `motored360`.
- **Python 3.9 o superior** (solo para la aplicación cliente).
- Git.

## Instalación y ejecución

Cada servicio se ejecuta en su propia terminal. Todos los comandos parten de la raíz del repositorio.

### 1. Base de datos

Crea un usuario con permisos sobre la base (cambia la clave) y carga el esquema con los datos de ejemplo. **El script borra y recrea `motored360`.**

```bash
sudo mariadb -e "CREATE USER IF NOT EXISTS 'motored'@'localhost' IDENTIFIED BY 'CAMBIA_ESTA_CLAVE';
                 GRANT ALL PRIVILEGES ON motored360.* TO 'motored'@'localhost'; FLUSH PRIVILEGES;"
sudo mariadb < 03_BASE_DATOS/motored360.sql
```

### 2. Secreto JWT

La API REST y el servicio SOAP deben usar **exactamente el mismo** `JWT_SECRET`. Genera uno y guárdalo para los dos `.env`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Los archivos `.env` **no se suben a GitHub**; cada integrante crea los suyos.

### 3. API REST (puerto 3000)

```bash
cd 04_API_REST/codigo_fuente
npm install
cp .env.example .env      # completa DB_USER, DB_PASSWORD y JWT_SECRET
npm start
```

### 4. Servicio SOAP (puerto 8000)

```bash
cd 05_API_SOAP/codigo_fuente
npm install
cp .env.example .env
```

El `.env` del SOAP necesita estas variables (el servicio **no arranca** sin `JWT_SECRET` ni `DB_USER`):

```
PORT=8000
JWT_SECRET=<el mismo valor que en la API REST>
DB_HOST=localhost
DB_USER=motored
DB_PASSWORD=<la clave del usuario>
DB_NAME=motored360
```

```bash
npm start      # debe mostrar "(MySQL activo)"
```

WSDL: <http://localhost:8000/ws/ventas-mantenimiento?wsdl>

### 5. Fachada de integración (puerto 4000)

```bash
cd 08_INTEGRACION
npm start
```

La fachada no necesita `JWT_SECRET`: reenvía el token del usuario a la API REST y al servicio SOAP, que son quienes lo validan.

### 6. Aplicación cliente (Python)

```bash
cd 06_APLICACION_CLIENTE/codigo_fuente
python3 -m venv .venv
source .venv/bin/activate          # en Windows: .venv\Scripts\activate
pip install -r requirements.txt
python cliente_motored.py
```

El cliente consume REST (`requests`), SOAP (`zeep`, a partir del WSDL) y la fachada. El menú cambia según el rol del usuario.

### Usuarios de prueba

| Correo | Rol |
|---|---|
| `admin@motored360.com` | ADMIN |
| `vendedor@motored360.com` | VENDEDOR |
| `tecnico@motored360.com` | TECNICO |

La clave de desarrollo está en [`04_API_REST/README.md`](04_API_REST/README.md); las contraseñas se guardan con hash bcrypt. Cámbiala antes de cualquier uso real.

## Pruebas

| Qué prueba | Dónde | Comando | Requiere |
|---|---|---|---|
| API REST | `04_API_REST/codigo_fuente` | `npm test` | Base cargada, REST en marcha |
| Servicio SOAP (24 pruebas) | `05_API_SOAP/codigo_fuente` | `npm test` | SOAP en marcha (otra terminal) |
| Integración con REST simulado (18 pruebas) | `08_INTEGRACION` | `npm test` | Solo haber hecho `npm install` en `05_API_SOAP/codigo_fuente` |
| Integración contra la pila real | `08_INTEGRACION` | `npm run test:real` | Base, REST, SOAP y fachada en marcha |
| Pruebas manuales | `09_PRUEBAS/` | Colección de Postman y proyecto de SoapUI | Servicios en marcha |

> `npm run test:real` registra ventas reales y descuenta stock de `VEH-02`. Para reiniciar los datos, vuelve a cargar `03_BASE_DATOS/motored360.sql`.

La matriz completa de casos, con su cobertura por requerimiento, está en [`09_PRUEBAS/evidencias/matriz_pruebas.xlsx`](09_PRUEBAS/evidencias/matriz_pruebas.xlsx), junto con las capturas de evidencia.

## Estructura del repositorio

| Carpeta | Contenido |
|---|---|
| [`01_ANALISIS`](01_ANALISIS/) | Análisis del sistema, diagrama de arquitectura SOA, comparativa REST vs SOAP y simulación de registro UDDI |
| [`02_DISENO`](02_DISENO/) | Contrato WSDL y diagramas de secuencia |
| [`03_BASE_DATOS`](03_BASE_DATOS/) | Esquema, datos de ejemplo y modelo entidad-relación |
| [`04_API_REST`](04_API_REST/) | API REST: código, endpoints y pruebas |
| [`05_API_SOAP`](05_API_SOAP/) | Servicio SOAP: código, WSDL, explicación y ejemplos XML |
| [`06_APLICACION_CLIENTE`](06_APLICACION_CLIENTE/) | Cliente en Python |
| [`07_SEGURIDAD`](07_SEGURIDAD/) | Configuración JWT, políticas de autorización y evidencias |
| [`08_INTEGRACION`](08_INTEGRACION/) | Fachada, adaptador SOAP↔JSON, orquestación y coreografía |
| [`09_PRUEBAS`](09_PRUEBAS/) | Postman, SoapUI, matrices de pruebas y de riesgos y capturas |
| [`10_BITACORA`](10_BITACORA/) | Seguimiento del equipo |

## Documentación clave

- [Análisis del sistema](01_ANALISIS/An%C3%A1lisis%20del%20Sistema_%20MOTORED%20360.pdf) y [comparativa REST vs SOAP](01_ANALISIS/Comparativa%20Rest%20vs%20SOAP.pdf).
- [Contrato WSDL](02_DISENO/contratos_servicios/VentasMantenimientoService.wsdl) y su [explicación](05_API_SOAP/explicacion_wsdl.md).
- [Configuración JWT](07_SEGURIDAD/autenticacion/jwt_config.md) y [matriz de riesgos](09_PRUEBAS/evidencias/matriz_riesgos.xlsx).
- [Patrones de integración](08_INTEGRACION/README.md).

## Decisiones de diseño y limitaciones

- **Venta integrada y venta directa:** la venta integrada (por la fachada) valida cliente y motocicleta, descuenta stock y registra la venta con compensación si algo falla. La venta directa por SOAP solo registra y **no** valida existencias ni descuenta stock.
- **Cantidad de unidades:** la tabla `ventas` guarda el monto total; las unidades se controlan en el inventario de la API REST.
- **HTTP en laboratorio:** los servicios usan HTTP sobre `localhost`. En un despliegue real se debe usar HTTPS.
- **Memoria:** el bus de eventos de la coreografía y el contador de intentos de login se pierden al reiniciar el servicio.

El detalle de amenazas, medidas y riesgos residuales está en la [matriz de riesgos](09_PRUEBAS/evidencias/matriz_riesgos.xlsx).

## Solución de problemas

- **`npm test` dice que no encuentra `package.json`:** ejecútalo dentro de `codigo_fuente/` (REST y SOAP) o de `08_INTEGRACION/`, no en la carpeta padre.
- **El SOAP se detiene con "falta DB_USER" o "falta JWT_SECRET":** revisa que su `.env` tenga esas variables.
- **`ECONNREFUSED 127.0.0.1:8000` al probar el SOAP:** el servicio no está corriendo, o su `PORT` en el `.env` no es 8000 (el 3000 es de la REST).
- **Login rechazado con 429:** 5 intentos fallidos con el mismo correo bloquean el login 15 minutos; reinicia la API REST para limpiar el contador.
- **`Cannot find module 'mysql2/promise'`:** ejecuta `npm install` en `05_API_SOAP/codigo_fuente`.

## Equipo

Proyecto desarrollado por el equipo de MOTORED 360 — INTEP, 2026.

- Juan Camilo Echavarria Tabares
- Melissa Gallon Jaramillo
- Juan Sebastian Bueno Quintan
- Julian David Osorio Vasquez
