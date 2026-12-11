#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
MOTORED 360 - Aplicación cliente (Python, consola)

Cliente escrito en Python, un lenguaje distinto al de los servicios (Node.js), que consume:
  * API REST (JSON)            -> login, motocicletas y clientes          [requests]
  * Servicio SOAP (XML + WSDL) -> RegistrarVenta, RegistrarMantenimiento
                                  y consulta de historial                 [zeep]
  * Fachada de integración     -> proceso de venta integrada (08_INTEGRACION)

Ofrece un menú distinto para cada rol (Administrador, Vendedor y Técnico). El token JWT se
guarda solo en memoria y se envía automáticamente:
  * REST y Fachada -> encabezado HTTP  Authorization: Bearer <token>
  * SOAP           -> encabezado SOAP  TokenHeader

Los menús solo muestran lo que cada rol puede hacer, pero la autorización real la hacen
siempre los servicios (por eso existe el menú "Pruebas de seguridad y errores").

Uso:  python cliente_motored.py
"""

import base64
import getpass
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

import requests
from zeep import Client
from zeep.exceptions import Fault, TransportError, ValidationError
from zeep.helpers import serialize_object
from zeep.transports import Transport

# =============================================================================
# 1. CONFIGURACIÓN (variables de entorno o archivo .env junto a este módulo)
# =============================================================================


def _cargar_env():
    """Lee el archivo .env (si existe) sin librerías externas. No pisa variables ya definidas."""
    ruta = Path(__file__).resolve().parent / ".env"
    if not ruta.exists():
        return
    for linea in ruta.read_text(encoding="utf-8").splitlines():
        linea = linea.strip()
        if not linea or linea.startswith("#") or "=" not in linea:
            continue
        clave, valor = linea.split("=", 1)
        os.environ.setdefault(clave.strip(), valor.strip())


_cargar_env()

REST_URL = os.environ.get("REST_URL", "http://localhost:3000").rstrip("/")
SOAP_WSDL = os.environ.get("SOAP_WSDL", "http://localhost:8000/ws/ventas-mantenimiento?wsdl")
FACHADA_URL = os.environ.get("FACHADA_URL", "http://localhost:4000").rstrip("/")
TIMEOUT = float(os.environ.get("TIMEOUT_SEGUNDOS", "10"))

ROLES = {"ADMIN": "Administrador", "VENDEDOR": "Vendedor", "TECNICO": "Técnico"}

# =============================================================================
# 2. ERRORES: un único tipo de error para fallos de cualquier servicio
# =============================================================================


class ErrorServicio(Exception):
    """Fallo devuelto por un servicio (REST, SOAP o Fachada) o al intentar conectarse a él."""

    def __init__(self, mensaje, estado=None, codigo=None, detalles=None, origen=None):
        super().__init__(mensaje)
        self.mensaje = mensaje
        self.estado = estado      # código HTTP (REST y Fachada); None en SOAP
        self.codigo = codigo      # código de negocio, p. ej. ROL_NO_AUTORIZADO
        self.detalles = detalles  # lista o diccionario con información adicional
        self.origen = origen      # "REST", "SOAP" o "FACHADA"


MENSAJES_HTTP = {
    400: "Los datos enviados no son válidos.",
    401: "No está autenticado o su sesión expiró.",
    403: "Su rol no tiene permiso para realizar esta operación.",
    404: "No se encontró el recurso solicitado.",
    409: "Conflicto: dato repetido, stock insuficiente o registros asociados.",
    413: "La petición es demasiado grande.",
    429: "Demasiados intentos fallidos. Espere unos minutos e intente de nuevo.",
    500: "El servicio tuvo un error interno.",
    502: "Falló una operación del proceso integrado (posible inconsistencia).",
    504: "Un servicio tardó demasiado en responder.",
}

MENSAJES_SOAP = {
    "TOKEN_AUSENTE": "La petición SOAP no incluyó el token de autenticación.",
    "TOKEN_INVALIDO": "El token es inválido o expiró.",
    "ROL_NO_AUTORIZADO": "Su rol no tiene permiso para esta operación SOAP.",
    "IDENTIDAD_NO_COINCIDE": "El vendedor o técnico indicado no coincide con el usuario autenticado.",
    "DATOS_INVALIDOS": "Los datos enviados al servicio SOAP no son válidos.",
    "ERROR_INTERNO": "El servicio SOAP tuvo un error interno.",
}


def es_error_de_sesion(error):
    """True si el error indica que el token ya no sirve (hay que volver a iniciar sesión)."""
    return error.estado == 401 or error.codigo in ("TOKEN_AUSENTE", "TOKEN_INVALIDO")


def mostrar_error(error, prefijo="  ✖ "):
    """Muestra un mensaje claro del error, sin trazas técnicas."""
    if error.estado:
        base = MENSAJES_HTTP.get(error.estado, "El servicio respondió con un error (HTTP %s)." % error.estado)
    elif error.codigo:
        base = MENSAJES_SOAP.get(error.codigo, "El servicio SOAP rechazó la operación.")
    else:
        base = "No se pudo completar la operación."
    print(prefijo + base)
    print("     Detalle: " + str(error.mensaje))
    if isinstance(error.detalles, list):
        for d in error.detalles:
            print("       - " + str(d))
    elif isinstance(error.detalles, dict):
        for k, v in error.detalles.items():
            print("       - %s: %s" % (k, v))
    meta = [x for x in (error.origen, ("HTTP %s" % error.estado) if error.estado else None, error.codigo) if x]
    if meta:
        print("     (" + " | ".join(meta) + ")")


# =============================================================================
# 3. SESIÓN: el token JWT vive solo en memoria
# =============================================================================


def leer_payload(token):
    """Lee el payload del JWT SIN verificar la firma (solo para mostrar id, rol y expiración).
    La verificación real la hacen siempre los servicios."""
    try:
        parte = token.split(".")[1]
        parte += "=" * (-len(parte) % 4)
        return json.loads(base64.urlsafe_b64decode(parte).decode("utf-8"))
    except (IndexError, ValueError, AttributeError):
        return {}


class Sesion:
    def __init__(self):
        self.token = None
        self.usuario = {}

    @property
    def activa(self):
        return bool(self.token)

    @property
    def rol(self):
        return self.usuario.get("rol") or leer_payload(self.token).get("rol")

    @property
    def id_usuario(self):
        return leer_payload(self.token).get("id") or self.usuario.get("id")

    @property
    def nombre(self):
        return self.usuario.get("nombre") or self.usuario.get("email") or "usuario"

    def expira(self):
        exp = leer_payload(self.token).get("exp")
        return datetime.fromtimestamp(exp) if isinstance(exp, (int, float)) else None

    def iniciar(self, token, usuario):
        self.token = token
        self.usuario = usuario or {}

    def cerrar(self):
        self.token = None
        self.usuario = {}


# =============================================================================
# 4. CLIENTES DE LOS SERVICIOS
# =============================================================================


class ClienteHttp:
    """Base para los servicios JSON sobre HTTP (REST y Fachada), con la librería requests."""

    def __init__(self, base_url, origen):
        self.base_url = base_url
        self.origen = origen

    @staticmethod
    def _id(valor):
        return quote(str(valor), safe="")

    def _solicitar(self, metodo, ruta, token=None, cuerpo=None):
        cabeceras = {"Accept": "application/json"}
        if token:
            cabeceras["Authorization"] = "Bearer " + token  # token JWT en el encabezado HTTP
        try:
            r = requests.request(metodo, self.base_url + ruta, headers=cabeceras, json=cuerpo, timeout=TIMEOUT)
        except requests.exceptions.RequestException as e:
            raise ErrorServicio(
                "No se pudo conectar con %s (%s). ¿Está en ejecución el servicio?" % (self.base_url, type(e).__name__),
                origen=self.origen,
            ) from e
        try:
            datos = r.json()
        except ValueError:
            datos = None
        if r.status_code >= 400:
            d = datos if isinstance(datos, dict) else {}
            raise ErrorServicio(
                d.get("mensaje") or d.get("error") or r.reason or "Error",
                estado=r.status_code, codigo=d.get("codigo"), detalles=d.get("detalles"), origen=self.origen,
            )
        return datos


class ApiRest(ClienteHttp):
    """API REST (04_API_REST): autenticación, motocicletas, clientes y usuarios."""

    def __init__(self):
        super().__init__(REST_URL, "REST")

    def login(self, email, password):
        return self._solicitar("POST", "/api/auth/login", cuerpo={"email": email, "password": password})

    # --- Motocicletas ---
    def catalogo(self):
        return self._solicitar("GET", "/api/motocicletas")

    def moto(self, id_moto):
        return self._solicitar("GET", "/api/motocicletas/" + self._id(id_moto))

    def crear_moto(self, token, datos):
        return self._solicitar("POST", "/api/motocicletas", token, datos)

    def editar_moto(self, token, id_moto, datos):
        return self._solicitar("PUT", "/api/motocicletas/" + self._id(id_moto), token, datos)

    def eliminar_moto(self, token, id_moto):
        return self._solicitar("DELETE", "/api/motocicletas/" + self._id(id_moto), token)

    def ajustar_stock(self, token, id_moto, cuerpo):
        return self._solicitar("PATCH", "/api/motocicletas/%s/stock" % self._id(id_moto), token, cuerpo)

    # --- Clientes ---
    def clientes(self, token):
        return self._solicitar("GET", "/api/clientes", token)

    def cliente(self, token, id_cliente):
        return self._solicitar("GET", "/api/clientes/" + self._id(id_cliente), token)

    def crear_cliente(self, token, datos):
        return self._solicitar("POST", "/api/clientes", token, datos)

    def editar_cliente(self, token, id_cliente, datos):
        return self._solicitar("PUT", "/api/clientes/" + self._id(id_cliente), token, datos)

    def eliminar_cliente(self, token, id_cliente):
        return self._solicitar("DELETE", "/api/clientes/" + self._id(id_cliente), token)

    # --- Usuarios (solo ADMIN) ---
    def usuarios(self, token):
        return self._solicitar("GET", "/api/usuarios", token)

    def crear_usuario(self, token, datos):
        return self._solicitar("POST", "/api/usuarios", token, datos)


class Fachada(ClienteHttp):
    """Capa de integración (08_INTEGRACION): procesos que combinan REST y SOAP."""

    def __init__(self):
        super().__init__(FACHADA_URL, "FACHADA")

    def venta_integrada(self, token, id_cliente, id_moto, cantidad):
        cuerpo = {"idCliente": id_cliente, "idVehiculo": id_moto, "cantidad": cantidad}
        return self._solicitar("POST", "/ventas-integradas", token, cuerpo)

    def mantenimiento_integrado(self, token, datos):
        return self._solicitar("POST", "/mantenimientos-integrados", token, datos)

    def eventos(self, token, limite=10):
        return self._solicitar("GET", "/api/integracion/eventos?limite=%d" % limite, token)


def _codigo_de_fault(fault):
    """Extrae <codigo> del detalle ErrorServicio de un soap:Fault (si viene)."""
    detalle = getattr(fault, "detail", None)
    if detalle is None:
        return None
    for elemento in detalle.iter():
        if str(elemento.tag).endswith("codigo"):
            return (elemento.text or "").strip() or None
    return None


class ServicioSoap:
    """Servicio SOAP (05_API_SOAP). zeep lee el contrato WSDL y genera las operaciones."""

    def __init__(self, wsdl=SOAP_WSDL):
        self.wsdl = wsdl
        self._cliente = None

    @property
    def cliente(self):
        if self._cliente is None:
            try:
                transporte = Transport(timeout=TIMEOUT, operation_timeout=TIMEOUT)
                self._cliente = Client(self.wsdl, transport=transporte)
            except Exception as e:  # zeep puede lanzar varios tipos de error al leer el WSDL
                raise ErrorServicio(
                    "No se pudo leer el WSDL en %s (%s). ¿Está en ejecución el servicio SOAP?" % (self.wsdl, type(e).__name__),
                    origen="SOAP",
                ) from e
        return self._cliente

    def operaciones(self):
        """Nombres de las operaciones que publica el WSDL."""
        servicio = next(iter(self.cliente.wsdl.services.values()))
        puerto = next(iter(servicio.ports.values()))
        return sorted(puerto.binding._operations.keys())

    def _llamar(self, operacion, token, **argumentos):
        if operacion not in self.operaciones():
            raise ErrorServicio(
                "La operación %s todavía no está publicada en el WSDL del servicio SOAP." % operacion, origen="SOAP"
            )
        try:
            # El token viaja en el encabezado SOAP TokenHeader, como declara el contrato WSDL.
            respuesta = getattr(self.cliente.service, operacion)(**argumentos, _soapheaders={"TokenHeader": token})
            return serialize_object(respuesta)
        except Fault as f:
            raise ErrorServicio(f.message, codigo=_codigo_de_fault(f), origen="SOAP") from f
        except (TypeError, ValidationError) as e:
            raise ErrorServicio("Los datos no coinciden con el contrato WSDL (%s)." % e, origen="SOAP") from e
        except (requests.exceptions.RequestException, TransportError) as e:
            raise ErrorServicio("Falló la comunicación con el servicio SOAP (%s)." % type(e).__name__, origen="SOAP") from e

    def registrar_venta(self, token, id_vehiculo, id_cliente, id_vendedor, monto_total, moneda="COP"):
        return self._llamar(
            "RegistrarVenta", token, idVehiculo=id_vehiculo, idCliente=id_cliente, idVendedor=id_vendedor,
            montoTotal=monto_total, moneda=moneda, fechaVenta=datetime.now(timezone.utc),
        )

    def registrar_mantenimiento(self, token, id_vehiculo, id_tecnico, tipo, descripcion, kilometraje, costo, fecha):
        return self._llamar(
            "RegistrarMantenimiento", token, idVehiculo=id_vehiculo, idTecnico=id_tecnico,
            tipoMantenimiento=tipo, descripcion=descripcion, kilometraje=kilometraje, costo=costo,
            fechaProgramada=fecha,
        )

    def consultar_historial(self, token, id_vehiculo):
        return self._llamar("ConsultarHistorialMantenimiento", token, idVehiculo=id_vehiculo)


# =============================================================================
# 5. UTILIDADES DE PANTALLA Y ENTRADA DE DATOS
# =============================================================================


def titulo(texto):
    print("\n" + "=" * 66)
    print(texto)
    print("=" * 66)


def formato_precio(valor):
    try:
        return "${:,.0f}".format(float(valor))
    except (TypeError, ValueError):
        return str(valor)


def tabla(filas, columnas):
    if not filas:
        print("  (sin resultados)")
        return
    textos = [[("" if f.get(c) is None else str(f.get(c))) for c in columnas] for f in filas]
    anchos = [max(len(c), *(len(t[i]) for t in textos)) for i, c in enumerate(columnas)]
    print("  " + "  ".join(c.upper().ljust(a) for c, a in zip(columnas, anchos)))
    print("  " + "  ".join("-" * a for a in anchos))
    for t in textos:
        print("  " + "  ".join(v.ljust(a) for v, a in zip(t, anchos)))


def pedir(etiqueta, defecto=None, obligatorio=True):
    """Pide un texto. Si hay valor por defecto, Enter lo conserva."""
    while True:
        sufijo = " [%s]" % defecto if defecto not in (None, "") else ""
        valor = input("  %s%s: " % (etiqueta, sufijo)).strip()
        if valor == "" and defecto is not None:
            return str(defecto)
        if valor != "" or not obligatorio:
            return valor
        print("    Este dato es obligatorio.")


def pedir_entero(etiqueta, defecto=None, minimo=None):
    while True:
        valor = pedir(etiqueta, defecto)
        try:
            n = int(valor)
        except ValueError:
            print("    Escriba un número entero.")
            continue
        if minimo is not None and n < minimo:
            print("    Debe ser mayor o igual a %s." % minimo)
            continue
        return n


def pedir_numero(etiqueta, defecto=None, minimo=None):
    while True:
        valor = pedir(etiqueta, defecto)
        try:
            n = float(valor.replace(",", "."))
        except ValueError:
            print("    Escriba un número.")
            continue
        if minimo is not None and n < minimo:
            print("    Debe ser mayor o igual a %s." % minimo)
            continue
        return n


def pedir_fecha(etiqueta, defecto):
    """Pide una fecha y hora en formato ISO 8601 (ej. 2026-12-20T09:00:00)."""
    while True:
        valor = pedir(etiqueta, defecto)
        try:
            fecha = datetime.fromisoformat(valor)
        except ValueError:
            print("    Formato no válido. Ejemplo: 2026-12-20T09:00:00")
            continue
        return fecha if fecha.tzinfo else fecha.replace(tzinfo=timezone.utc)


def confirmar(pregunta):
    return input("  %s (s/n): " % pregunta).strip().lower() in ("s", "si", "sí", "y", "yes")


def imprimir_datos(datos, formatos=None):
    formatos = formatos or {}
    for clave, valor in datos.items():
        print("  %-14s %s" % (clave + ":", formatos.get(clave, lambda v: v)(valor)))


# =============================================================================
# 6. APLICACIÓN: pantalla de login y menús por rol
# =============================================================================


class Aplicacion:
    def __init__(self):
        self.sesion = Sesion()
        self.rest = ApiRest()
        self.soap = ServicioSoap()
        self.fachada = Fachada()

    # ---------------------------------------------------------------- login
    def pantalla_login(self):
        """Devuelve False si el usuario decide salir de la aplicación."""
        titulo("MOTORED 360 - Inicio de sesión")
        print("  (deje el correo vacío para salir)")
        email = input("  Correo: ").strip()
        if not email:
            return False
        password = getpass.getpass("  Contraseña: ")
        try:
            r = self.rest.login(email, password)  # endpoint de login (REST)
        except ErrorServicio as e:
            mostrar_error(e)
            return True
        self.sesion.iniciar(r["token"], r["usuario"])
        print("\n  Inicio de sesión exitoso. Bienvenido, %s (%s)." % (self.sesion.nombre, ROLES.get(self.sesion.rol, self.sesion.rol)))
        return True

    # ------------------------------------------------------------ ejecución
    def ejecutar_accion(self, accion):
        """Ejecuta una opción del menú. Ningún error de un servicio cierra la aplicación."""
        try:
            accion()
        except ErrorServicio as e:
            mostrar_error(e)
            if self.sesion.activa and es_error_de_sesion(e):
                print("  Su sesión ya no es válida. Vuelva a iniciar sesión.")
                self.sesion.cerrar()
        except KeyboardInterrupt:
            print("\n  Operación cancelada.")
        except EOFError:
            raise
        except Exception as e:  # último recurso: un fallo inesperado no debe cerrar la aplicación
            print("  ✖ Ocurrió un error inesperado (%s): %s" % (type(e).__name__, e))

    # ---------------------------------------------------- opciones comunes
    def ver_catalogo(self):
        motos = self.rest.catalogo()
        filas = [dict(m, precio=formato_precio(m.get("precio")), disponible="Sí" if m.get("disponible") else "No") for m in motos]
        tabla(filas, ["id", "marca", "modelo", "cilindraje", "anio", "precio", "stock", "disponible"])

    def ver_moto(self):
        m = self.rest.moto(pedir("Id de la motocicleta"))
        imprimir_datos(m, {"precio": formato_precio, "disponible": lambda v: "Sí" if v else "No"})

    def ver_sesion(self):
        s = self.sesion
        imprimir_datos({
            "usuario": s.nombre, "rol": ROLES.get(s.rol, s.rol), "id": s.id_usuario,
            "token expira": s.expira().strftime("%Y-%m-%d %H:%M:%S") if s.expira() else "desconocido",
            "REST": REST_URL, "SOAP (WSDL)": SOAP_WSDL, "Fachada": FACHADA_URL,
        })

    # --------------------------------------------------- motocicletas (REST)
    def crear_moto(self):
        datos = {
            "id": pedir("Id (ej. VEH-04)"),
            "marca": pedir("Marca"),
            "modelo": pedir("Modelo"),
            "cilindraje": pedir_entero("Cilindraje (cc)", minimo=1),
            "anio": pedir_entero("Año", minimo=1980),
            "precio": pedir_numero("Precio", minimo=0.01),
            "stock": pedir_entero("Existencias iniciales", 0, 0),
        }
        r = self.rest.crear_moto(self.sesion.token, datos)
        print("  ✔ %s (id %s)" % (r.get("mensaje"), r.get("id")))

    def editar_moto(self):
        id_moto = pedir("Id de la motocicleta a editar")
        m = self.rest.moto(id_moto)
        print("  Enter conserva el valor actual.")
        cambios = {}
        marca = pedir("Marca", m["marca"])
        if marca != m["marca"]:
            cambios["marca"] = marca
        modelo = pedir("Modelo", m["modelo"])
        if modelo != m["modelo"]:
            cambios["modelo"] = modelo
        cilindraje = pedir_entero("Cilindraje (cc)", m["cilindraje"], 1)
        if cilindraje != m["cilindraje"]:
            cambios["cilindraje"] = cilindraje
        anio = pedir_entero("Año", m["anio"], 1980)
        if anio != m["anio"]:
            cambios["anio"] = anio
        precio = pedir_numero("Precio", float(m["precio"]), 0.01)
        if abs(precio - float(m["precio"])) > 0.001:
            cambios["precio"] = precio
        if not cambios:
            print("  No hay cambios para guardar.")
            return
        r = self.rest.editar_moto(self.sesion.token, id_moto, cambios)
        print("  ✔ %s" % r.get("mensaje"))

    def eliminar_moto(self):
        id_moto = pedir("Id de la motocicleta a eliminar")
        if not confirmar("¿Eliminar la motocicleta %s?" % id_moto):
            print("  Operación cancelada.")
            return
        print("  ✔ %s" % self.rest.eliminar_moto(self.sesion.token, id_moto).get("mensaje"))

    def ajustar_stock(self):
        id_moto = pedir("Id de la motocicleta")
        actual = self.rest.moto(id_moto)
        print("  Existencias actuales de %s: %s" % (id_moto, actual["stock"]))
        print("    1. Sumar o restar una cantidad")
        print("    2. Fijar un valor exacto")
        if pedir("Opción", "1") == "2":
            cuerpo = {"nuevoStock": pedir_entero("Nuevo valor de existencias", minimo=0)}
        else:
            cuerpo = {"cantidad": pedir_entero("Cantidad (negativa descuenta, positiva suma)")}
        r = self.rest.ajustar_stock(self.sesion.token, id_moto, cuerpo)
        print("  ✔ Existencias de %s: %s (disponible: %s)" % (r["id"], r["stock"], "Sí" if r["disponible"] else "No"))

    # ------------------------------------------------------ clientes (REST)
    def listar_clientes(self):
        tabla(self.rest.clientes(self.sesion.token), ["id", "documento", "nombre", "telefono", "email"])

    def ver_cliente(self):
        imprimir_datos(self.rest.cliente(self.sesion.token, pedir("Id del cliente")))

    def crear_cliente(self):
        datos = {
            "id": pedir("Id (ej. CLI-03)"),
            "documento": pedir("Documento"),
            "nombre": pedir("Nombre completo"),
            "telefono": pedir("Teléfono"),
        }
        email = pedir("Correo (opcional)", obligatorio=False)
        direccion = pedir("Dirección (opcional)", obligatorio=False)
        if email:
            datos["email"] = email
        if direccion:
            datos["direccion"] = direccion
        r = self.rest.crear_cliente(self.sesion.token, datos)
        print("  ✔ %s (id %s)" % (r.get("mensaje"), r.get("id")))

    def editar_cliente(self):
        id_cliente = pedir("Id del cliente a editar")
        c = self.rest.cliente(self.sesion.token, id_cliente)
        print("  Enter conserva el valor actual.")
        cambios = {}
        for campo, etiqueta in (("documento", "Documento"), ("nombre", "Nombre"), ("telefono", "Teléfono"),
                                ("email", "Correo"), ("direccion", "Dirección")):
            actual = c.get(campo) or ""
            nuevo = pedir(etiqueta, actual, obligatorio=False)
            if nuevo and nuevo != actual:
                cambios[campo] = nuevo
        if not cambios:
            print("  No hay cambios para guardar.")
            return
        print("  ✔ %s" % self.rest.editar_cliente(self.sesion.token, id_cliente, cambios).get("mensaje"))

    def eliminar_cliente(self):
        id_cliente = pedir("Id del cliente a eliminar")
        if not confirmar("¿Eliminar al cliente %s?" % id_cliente):
            print("  Operación cancelada.")
            return
        print("  ✔ %s" % self.rest.eliminar_cliente(self.sesion.token, id_cliente).get("mensaje"))

    # ------------------------------------------------------ usuarios (REST)
    def listar_usuarios(self):
        filas = [dict(u, activo="Sí" if u.get("activo") else "No") for u in self.rest.usuarios(self.sesion.token)]
        tabla(filas, ["id", "nombre", "email", "rol", "activo"])

    def crear_usuario(self):
        datos = {
            "id": pedir("Id (ej. VND-02)"),
            "nombre": pedir("Nombre"),
            "email": pedir("Correo"),
        }
        datos["password"] = getpass.getpass("  Contraseña (8 a 72 caracteres): ")
        datos["rol"] = pedir("Rol (ADMIN, VENDEDOR o TECNICO)").upper()
        r = self.rest.crear_usuario(self.sesion.token, datos)
        print("  ✔ %s (id %s, rol %s)" % (r.get("mensaje"), r.get("id"), r.get("rol")))

    # ------------------------------------------------- ventas (Fachada/SOAP)
    def venta_integrada(self):
        """Venta orquestada: la Fachada valida cliente y stock (REST), reserva el stock y registra la venta (SOAP)."""
        r = self.fachada.venta_integrada(
            self.sesion.token, pedir("Id del cliente"), pedir("Id de la motocicleta"), pedir_entero("Cantidad", 1, 1)
        )
        v = r["venta"]
        print("  ✔ %s" % r.get("mensaje"))
        print("    Venta %s (%s) por %s %s" % (v["codigoVenta"], v["estado"], formato_precio(v["montoTotal"]), v["moneda"]))
        print("    Existencias restantes de %s: %s" % (v["idVehiculo"], r["inventarioActualizado"]["stock"]))
        print("    Pasos: " + " -> ".join("%s %s" % (p["servicio"], p["accion"]) for p in r["pasos"]))

    def venta_soap_directa(self):
        """Consumo directo de RegistrarVenta (SOAP). No descuenta existencias."""
        id_cliente = pedir("Id del cliente")
        id_moto = pedir("Id de la motocicleta")
        cantidad = pedir_entero("Cantidad", 1, 1)
        id_vendedor = pedir("Id del vendedor", self.sesion.id_usuario) if self.sesion.rol == "ADMIN" else self.sesion.id_usuario
        monto = round(float(self.rest.moto(id_moto)["precio"]) * cantidad, 2)
        print("  Monto calculado con el precio de inventario: %s" % formato_precio(monto))
        print("  AVISO: esta operación NO descuenta existencias. Para el flujo completo use la venta integrada.")
        if not confirmar("¿Registrar la venta directamente en el servicio SOAP?"):
            print("  Operación cancelada.")
            return
        r = self.soap.registrar_venta(self.sesion.token, id_moto, id_cliente, id_vendedor, monto)
        print("  ✔ [SOAP] Venta %s (%s): %s" % (r["codigoVenta"], r["estado"], r["mensaje"]))

    # --------------------------------------------- mantenimiento (SOAP/Fachada)
    def _datos_mantenimiento(self):
        return {
            "idVehiculo": pedir("Id de la motocicleta"),
            "tipoMantenimiento": pedir("Tipo de mantenimiento", "PREVENTIVO"),
            "descripcion": pedir("Descripción", "Revisión general"),
            "kilometraje": pedir_entero("Kilometraje", minimo=0),
            "costo": pedir_numero("Costo", 0, 0),
        }

    def mantenimiento_soap(self):
        """Consumo directo de RegistrarMantenimiento (SOAP)."""
        d = self._datos_mantenimiento()
        id_tecnico = pedir("Id del técnico", self.sesion.id_usuario) if self.sesion.rol == "ADMIN" else self.sesion.id_usuario
        fecha = pedir_fecha("Fecha programada (ISO 8601)", (datetime.now() + timedelta(days=7)).strftime("%Y-%m-%dT%H:%M:%S"))
        r = self.soap.registrar_mantenimiento(
            self.sesion.token, d["idVehiculo"], id_tecnico, d["tipoMantenimiento"], d["descripcion"],
            d["kilometraje"], d["costo"], fecha,
        )
        print("  ✔ [SOAP] Orden %s (%s): %s" % (r["codigoOrden"], r["estado"], r["mensaje"]))

    def mantenimiento_integrado(self):
        """Mantenimiento por la Fachada: verifica la motocicleta (REST) y registra la orden (SOAP)."""
        r = self.fachada.mantenimiento_integrado(self.sesion.token, self._datos_mantenimiento())
        print("  ✔ %s" % r.get("mensaje", "Mantenimiento integrado registrado"))
        for clave in ("mantenimiento", "orden"):
            if isinstance(r.get(clave), dict):
                print("    " + json.dumps(r[clave], ensure_ascii=False, default=str))

    def historial(self):
        """Consulta del historial de mantenimiento de una motocicleta (SOAP)."""
        resultado = self.soap.consultar_historial(self.sesion.token, pedir("Id de la motocicleta"))
        print(json.dumps(resultado, indent=2, ensure_ascii=False, default=str))

    def ver_eventos(self):
        tabla(self.fachada.eventos(self.sesion.token, 10).get("eventos", []), ["fecha", "tipo", "origen"])

    # ------------------------------------- pruebas de seguridad (evidencias)
    def _intentar(self, descripcion, accion):
        """Ejecuta una acción que normalmente DEBE ser bloqueada y muestra cómo responde el sistema."""
        print("\n  Intento: " + descripcion)
        try:
            accion()
        except ErrorServicio as e:
            mostrar_error(e, prefijo="  ✔ Bloqueado por el sistema: ")
            return
        print("  ⚠ La acción se ejecutó: este rol sí tiene permiso para ella.")

    def _prueba_accion_no_permitida(self):
        token, rol, yo = self.sesion.token, self.sesion.rol, self.sesion.id_usuario
        if rol == "TECNICO":
            self._intentar("el técnico intenta registrar una venta (SOAP)",
                           lambda: self.soap.registrar_venta(token, "VEH-01", "CLI-01", yo, 1000000))
            self._intentar("el técnico intenta consultar clientes (REST)", lambda: self.rest.clientes(token))
        elif rol == "VENDEDOR":
            self._intentar("el vendedor intenta programar un mantenimiento (SOAP)",
                           lambda: self.soap.registrar_mantenimiento(token, "VEH-01", yo, "PREVENTIVO", "x", 0, 0, datetime.now(timezone.utc)))
            self._intentar("el vendedor intenta registrar una motocicleta (REST)",
                           lambda: self.rest.crear_moto(token, {"id": "T-SEG", "marca": "x", "modelo": "x", "cilindraje": 100, "anio": 2026, "precio": 1000000}))
        else:
            print("  El administrador tiene acceso a todas las operaciones. Inicie sesión como Vendedor o Técnico")
            print("  para ver el bloqueo por rol, o use las otras pruebas de este menú.")

    def _prueba_stock_insuficiente(self):
        if self.sesion.rol not in ("ADMIN", "VENDEDOR"):
            print("  Este rol no registra ventas. Use un usuario Vendedor o Administrador.")
            return
        id_moto = pedir("Id de la motocicleta", "VEH-01")
        self._intentar("registrar una venta de 999999 unidades (más de las existencias)",
                       lambda: self.fachada.venta_integrada(self.sesion.token, "CLI-01", id_moto, 999999))

    def _prueba_token_alterado(self):
        falso = self.sesion.token[:-4] + ("AAAA" if not self.sesion.token.endswith("AAAA") else "BBBB")
        self._intentar("usar un token alterado en la API REST", lambda: self.rest.usuarios(falso))
        self._intentar("usar un token alterado en el servicio SOAP",
                       lambda: self.soap.registrar_mantenimiento(falso, "VEH-01", "TEC-01", "PREVENTIVO", "x", 0, 0, datetime.now(timezone.utc)))

    def _prueba_recurso_inexistente(self):
        self._intentar("consultar una motocicleta que no existe", lambda: self.rest.moto("NO-EXISTE"))

    def _prueba_registro_duplicado(self):
        if self.sesion.rol != "ADMIN":
            print("  Esta prueba solo está disponible para el Administrador.")
            return
        self._intentar("registrar una motocicleta con un id que ya existe (VEH-01)",
                       lambda: self.rest.crear_moto(self.sesion.token, {"id": "VEH-01", "marca": "x", "modelo": "x", "cilindraje": 100, "anio": 2026, "precio": 1000000}))

    def menu_pruebas(self):
        pruebas = [
            ("Acción no permitida para mi rol (403 / ROL_NO_AUTORIZADO)", self._prueba_accion_no_permitida),
            ("Venta con existencias insuficientes (409)", self._prueba_stock_insuficiente),
            ("Token alterado (401 / TOKEN_INVALIDO)", self._prueba_token_alterado),
            ("Recurso inexistente (404)", self._prueba_recurso_inexistente),
            ("Registro duplicado (409, solo Administrador)", self._prueba_registro_duplicado),
        ]
        while True:
            titulo("Pruebas de seguridad y errores controlados")
            print("  Estas pruebas intentan acciones que el sistema debe rechazar; no modifican datos.")
            for i, (etiqueta, _) in enumerate(pruebas, 1):
                print("  %2d. %s" % (i, etiqueta))
            print("   0. Volver")
            eleccion = input("\n  Seleccione una opción: ").strip()
            if eleccion == "0":
                return
            if not eleccion.isdigit() or not 1 <= int(eleccion) <= len(pruebas):
                print("  Opción no válida.")
                continue
            self.ejecutar_accion(pruebas[int(eleccion) - 1][1])
            input("\n  Presione Enter para continuar...")

    # -------------------------------------------------------------- menús
    def opciones_del_rol(self):
        catalogo = [("Ver catálogo de motocicletas (REST)", self.ver_catalogo),
                    ("Consultar una motocicleta (REST)", self.ver_moto)]
        cierre = [("Pruebas de seguridad y errores (evidencias)", self.menu_pruebas),
                  ("Información de mi sesión", self.ver_sesion)]
        rol = self.sesion.rol
        if rol == "ADMIN":
            return catalogo + [
                ("Registrar motocicleta (REST)", self.crear_moto),
                ("Editar motocicleta (REST)", self.editar_moto),
                ("Eliminar motocicleta (REST)", self.eliminar_moto),
                ("Ajustar existencias (REST)", self.ajustar_stock),
                ("Listar clientes (REST)", self.listar_clientes),
                ("Consultar un cliente (REST)", self.ver_cliente),
                ("Registrar cliente (REST)", self.crear_cliente),
                ("Editar cliente (REST)", self.editar_cliente),
                ("Eliminar cliente (REST)", self.eliminar_cliente),
                ("Listar usuarios (REST)", self.listar_usuarios),
                ("Crear usuario (REST)", self.crear_usuario),
                ("Registrar venta integrada (Fachada: REST + SOAP)", self.venta_integrada),
                ("Registrar venta directa (SOAP, sin descontar stock)", self.venta_soap_directa),
                ("Registrar mantenimiento (SOAP)", self.mantenimiento_soap),
                ("Mantenimiento integrado (Fachada: REST + SOAP)", self.mantenimiento_integrado),
                ("Consultar historial de mantenimiento (SOAP)", self.historial),
                ("Ver eventos de integración (Fachada)", self.ver_eventos),
            ] + cierre
        if rol == "VENDEDOR":
            return catalogo + [
                ("Listar clientes (REST)", self.listar_clientes),
                ("Consultar un cliente (REST)", self.ver_cliente),
                ("Registrar cliente (REST)", self.crear_cliente),
                ("Editar cliente (REST)", self.editar_cliente),
                ("Registrar venta integrada (Fachada: REST + SOAP)", self.venta_integrada),
                ("Registrar venta directa (SOAP, sin descontar stock)", self.venta_soap_directa),
            ] + cierre
        if rol == "TECNICO":
            return catalogo + [
                ("Registrar mantenimiento (SOAP)", self.mantenimiento_soap),
                ("Mantenimiento integrado (Fachada: REST + SOAP)", self.mantenimiento_integrado),
                ("Consultar historial de mantenimiento (SOAP)", self.historial),
            ] + cierre
        return catalogo + cierre[1:]

    def menu_principal(self):
        opciones = self.opciones_del_rol()
        while self.sesion.activa:
            titulo("MOTORED 360 - Panel de %s | %s" % (ROLES.get(self.sesion.rol, self.sesion.rol), self.sesion.nombre))
            for i, (etiqueta, _) in enumerate(opciones, 1):
                print("  %2d. %s" % (i, etiqueta))
            print("   0. Cerrar sesión")
            eleccion = input("\n  Seleccione una opción: ").strip()
            if eleccion == "0":
                self.sesion.cerrar()
                print("  Sesión cerrada.")
                return
            if not eleccion.isdigit() or not 1 <= int(eleccion) <= len(opciones):
                print("  Opción no válida.")
                continue
            self.ejecutar_accion(opciones[int(eleccion) - 1][1])
            if self.sesion.activa:
                input("\n  Presione Enter para continuar...")

    def ejecutar(self):
        print("MOTORED 360 - Cliente Python")
        print("  REST: %s\n  SOAP: %s\n  Fachada: %s" % (REST_URL, SOAP_WSDL, FACHADA_URL))
        while True:
            if not self.sesion.activa:
                if not self.pantalla_login():
                    break
                continue
            self.menu_principal()
        print("\nHasta pronto.")


def main():
    try:
        Aplicacion().ejecutar()
    except (KeyboardInterrupt, EOFError):
        print("\nAplicación cerrada.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
