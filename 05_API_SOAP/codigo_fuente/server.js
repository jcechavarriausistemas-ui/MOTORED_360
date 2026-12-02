require("dotenv").config();
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const soap = require("soap");
const jwt = require("jsonwebtoken");

const PORT = process.env.PORT || 8000;
const NS = "http://motored360.com/ws/ventas-mantenimiento";

// El secreto NO tiene valor por defecto: debe venir del .env y ser el mismo
// que usa la API REST (07_SEGURIDAD/autenticacion/jwt_config.md).
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error("ERROR: falta JWT_SECRET. Copia .env.example a .env y define el valor.");
  process.exit(1);
}

// Roles permitidos por operacion (deben coincidir con la matriz de 07_SEGURIDAD/autorizacion).
const PERMISOS = {
  RegistrarVenta: ["ADMIN", "VENDEDOR"],
  RegistrarMantenimiento: ["ADMIN", "TECNICO"],
};

// ---------- Errores de negocio (se devuelven como soap:Fault con ErrorServicio) ----------
class ErrorServicio extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.codigo = codigo;
  }
}
const datosInvalidos = (mensaje) => new ErrorServicio("DATOS_INVALIDOS", mensaje);

function aFault(err) {
  const conocido = err instanceof ErrorServicio;
  if (!conocido) console.error(err);
  const codigo = conocido ? err.codigo : "ERROR_INTERNO";
  const mensaje = conocido ? err.message : "Error interno del servicio.";
  return {
    Fault: {
      faultcode: conocido ? "Client" : "Server",
      faultstring: mensaje,
      detail: { ErrorServicio: { attributes: { xmlns: NS }, codigo, mensaje } },
    },
  };
}

// ---------- Autenticacion y autorizacion ----------
function validarToken(token) {
  if (!token) {
    throw new ErrorServicio("TOKEN_AUSENTE", "Token ausente en la cabecera SOAP (TokenHeader).");
  }
  const limpio = String(token).replace(/^Bearer\s+/i, "").trim();
  try {
    return jwt.verify(limpio, JWT_SECRET, { algorithms: ["HS256"] });
  } catch (err) {
    const msg = err.name === "TokenExpiredError" ? "Token expirado." : "Token invalido.";
    throw new ErrorServicio("TOKEN_INVALIDO", msg);
  }
}

function autorizarOperacion(payload, operacion) {
  if (!payload.rol) {
    throw new ErrorServicio("ROL_NO_AUTORIZADO", "El token no incluye el claim 'rol'.");
  }
  const permitidos = PERMISOS[operacion] || [];
  if (!permitidos.includes(payload.rol)) {
    throw new ErrorServicio("ROL_NO_AUTORIZADO", `El rol '${payload.rol}' no esta autorizado para ${operacion}.`);
  }
}

// El vendedor/tecnico lo define el token, no el cliente. Solo ADMIN puede actuar a nombre de otro.
function validarIdentidad(payload, campo, valor) {
  if (payload.rol === "ADMIN") return;
  const idToken = payload.id || payload.sub;
  if (valor !== idToken) {
    throw new ErrorServicio("IDENTIDAD_NO_COINCIDE", `${campo} debe coincidir con el usuario autenticado.`);
  }
}

// ---------- Validacion de datos de entrada ----------
function texto(args, campo, max, obligatorio = true) {
  const v = args[campo];
  if (v === undefined || v === null || String(v).trim() === "") {
    if (obligatorio) throw datosInvalidos(`${campo} es obligatorio.`);
    return "";
  }
  const s = String(v).trim();
  if (s.length > max) throw datosInvalidos(`${campo} no puede superar ${max} caracteres.`);
  return s;
}

function numero(args, campo, { min, exclusivo = false, entero = false }) {
  const v = args[campo];
  const n = Number(v);
  if (v === undefined || v === null || String(v).trim() === "" || !Number.isFinite(n)) {
    throw datosInvalidos(`${campo} debe ser un numero.`);
  }
  if (entero && !Number.isInteger(n)) throw datosInvalidos(`${campo} debe ser un numero entero.`);
  if (exclusivo ? n <= min : n < min) {
    throw datosInvalidos(`${campo} debe ser ${exclusivo ? "mayor que" : "mayor o igual a"} ${min}.`);
  }
  return n;
}

function fecha(args, campo) {
  const v = args[campo];
  const d = new Date(v);
  if (v === undefined || v === null || Number.isNaN(d.getTime())) {
    throw datosInvalidos(`${campo} debe ser una fecha y hora valida (ISO 8601).`);
  }
  return d;
}

function moneda(args) {
  const m = texto(args, "moneda", 10, false).toUpperCase() || "COP";
  if (!/^[A-Z]{3}$/.test(m)) throw datosInvalidos("moneda debe ser un codigo de 3 letras (ej. COP).");
  return m;
}

const generarCodigo = (prefijo) => `${prefijo}-${Date.now()}-${crypto.randomInt(1000, 10000)}`;

// ---------- Envoltorio comun de las operaciones ----------
function ejecutarConAuth(operacion, handler) {
  return async (args, _cb, soapHeader) => {
    try {
      const payload = validarToken(soapHeader?.TokenHeader);
      autorizarOperacion(payload, operacion);
      return await handler(args || {}, payload);
    } catch (err) {
      throw aFault(err);
    }
  };
}

const service = {
  VentasMantenimientoService: {
    VentasMantenimientoPort: {
      RegistrarVenta: ejecutarConAuth("RegistrarVenta", async (args, payload) => {
        const venta = {
          idVehiculo: texto(args, "idVehiculo", 20),
          idCliente: texto(args, "idCliente", 20),
          idVendedor: texto(args, "idVendedor", 20),
          montoTotal: numero(args, "montoTotal", { min: 0, exclusivo: true }),
          moneda: moneda(args),
          fechaVenta: fecha(args, "fechaVenta"),
        };
        validarIdentidad(payload, "idVendedor", venta.idVendedor);
        // PENDIENTE (integracion): verificar que la moto y el cliente existen, guardar en la
        // tabla `ventas` y descontar stock (PATCH /api/motocicletas/:id/stock en la API REST).
        return {
          codigoVenta: generarCodigo("VTA"),
          estado: "REGISTRADA",
          mensaje: `Venta registrada para el vehiculo ${venta.idVehiculo}`,
        };
      }),

      RegistrarMantenimiento: ejecutarConAuth("RegistrarMantenimiento", async (args, payload) => {
        const orden = {
          idVehiculo: texto(args, "idVehiculo", 20),
          idTecnico: texto(args, "idTecnico", 20),
          tipoMantenimiento: texto(args, "tipoMantenimiento", 50),
          descripcion: texto(args, "descripcion", 500, false),
          kilometraje: numero(args, "kilometraje", { min: 0, entero: true }),
          costo: numero(args, "costo", { min: 0 }),
          fechaProgramada: fecha(args, "fechaProgramada"),
        };
        validarIdentidad(payload, "idTecnico", orden.idTecnico);
        // PENDIENTE (integracion): verificar que la moto existe y guardar en `mantenimientos`.
        return {
          codigoOrden: generarCodigo("MNT"),
          estado: "PROGRAMADO",
          mensaje: `Mantenimiento (${orden.tipoMantenimiento}) programado para ${orden.idVehiculo}`,
        };
      }),
    },
  },
};

const wsdlPath = path.join(
  __dirname,
  "../../02_DISENO/contratos_servicios/VentasMantenimientoService.wsdl"
);
const wsdlXml = fs.readFileSync(wsdlPath, "utf8");

const server = http.createServer((req, res) => {
  res.statusCode = 404;
  res.end("Not Found");
});

server.listen(PORT, () => {
  soap.listen(server, "/ws/ventas-mantenimiento", service, wsdlXml);
  console.log(`Servicio SOAP corriendo en http://localhost:${PORT}/ws/ventas-mantenimiento?wsdl`);
});
