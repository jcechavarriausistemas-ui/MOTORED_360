require("dotenv").config();
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const soap = require("soap");
const jwt = require("jsonwebtoken");
const mysql = require("mysql2/promise");

const PORT = process.env.PORT || 8000;
const NS = "http://motored360.com/ws/ventas-mantenimiento";

// El secreto NO tiene valor por defecto: debe venir del .env y ser el mismo
// que usa la API REST (07_SEGURIDAD/autenticacion/jwt_config.md).
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error("ERROR: falta JWT_SECRET. Copia .env.example a .env y define el valor.");
  process.exit(1);
}

// Conexion a MySQL/MariaDB. Si SOAP_SIN_BD=1 o no hay DB_USER (ej. pruebas con mock en 08_INTEGRACION),
// el servicio funciona en memoria sin romper la suite de integracion.
const SIN_BD = process.env.SOAP_SIN_BD === "1";
if (!SIN_BD && !process.env.DB_USER) {
  console.error("ERROR: falta DB_USER. Define las credenciales en el .env o usa SOAP_SIN_BD=1 solo para pruebas.");
  process.exit(1);
}
const USAR_BD = !SIN_BD;

const pool = USAR_BD
  ? mysql.createPool({
      host: process.env.DB_HOST || "localhost",
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD || "",
      database: process.env.DB_NAME || "motored360",
      waitForConnections: true,
      connectionLimit: 10,
    })
  : null;

if (!USAR_BD) {
  console.warn("AVISO: Servicio SOAP ejecutandose sin persistencia en MySQL (falta DB_USER o SOAP_SIN_BD=1).");
}

// Roles permitidos por operacion (deben coincidir con la matriz de 07_SEGURIDAD/autorizacion).
const PERMISOS = {
  RegistrarVenta: ["ADMIN", "VENDEDOR"],
  RegistrarMantenimiento: ["ADMIN", "TECNICO"],
  ConsultarHistorialMantenimiento: ["ADMIN", "TECNICO"],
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

// ---------- Persistencia en MySQL (consultas parametrizadas) ----------
async function guardarVenta(codigoVenta, venta, estado) {
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO ventas
        (codigoVenta, idVehiculo, idCliente, idVendedor, montoTotal, moneda, fechaVenta, estado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        codigoVenta,
        venta.idVehiculo,
        venta.idCliente,
        venta.idVendedor,
        venta.montoTotal,
        venta.moneda,
        venta.fechaVenta,
        estado,
      ]
    );
  } catch (err) {
    if (err.code === "ER_NO_REFERENCED_ROW_2") {
      throw datosInvalidos("El vehiculo, cliente o vendedor indicado no existe en la base de datos.");
    }
    throw err;
  }
}

async function guardarMantenimiento(codigoOrden, orden, estado) {
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO mantenimientos
        (codigoOrden, idVehiculo, idTecnico, tipoMantenimiento, descripcion, kilometraje, costo, fechaProgramada, estado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        codigoOrden,
        orden.idVehiculo,
        orden.idTecnico,
        orden.tipoMantenimiento,
        orden.descripcion || null,
        orden.kilometraje,
        orden.costo,
        orden.fechaProgramada,
        estado,
      ]
    );
  } catch (err) {
    if (err.code === "ER_NO_REFERENCED_ROW_2") {
      throw datosInvalidos("El vehiculo o tecnico indicado no existe en la base de datos.");
    }
    throw err;
  }
}

async function obtenerHistorial(idVehiculo) {
  if (!pool) return [];
  const [filas] = await pool.query(
    `SELECT codigoOrden, idTecnico, tipoMantenimiento, descripcion,
            kilometraje, costo, fechaProgramada, estado
     FROM mantenimientos
     WHERE idVehiculo = ?
     ORDER BY fechaProgramada DESC`,
    [idVehiculo]
  );
  return filas.map((f) => ({
    ...f,
    descripcion: f.descripcion || "",
    costo: String(f.costo),
    fechaProgramada: f.fechaProgramada.toISOString(),
  }));
}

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

        const codigoVenta = generarCodigo("VTA");
        const estado = "REGISTRADA";
        await guardarVenta(codigoVenta, venta, estado);

        return {
          codigoVenta,
          estado,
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

        const codigoOrden = generarCodigo("MNT");
        const estado = "PROGRAMADO";
        await guardarMantenimiento(codigoOrden, orden, estado);

        return {
          codigoOrden,
          estado,
          mensaje: `Mantenimiento (${orden.tipoMantenimiento}) programado para ${orden.idVehiculo}`,
        };
      }),

      ConsultarHistorialMantenimiento: ejecutarConAuth("ConsultarHistorialMantenimiento", async (args) => {
        const idVehiculo = texto(args, "idVehiculo", 20);
        const mantenimiento = await obtenerHistorial(idVehiculo);
        return { idVehiculo, total: mantenimiento.length, mantenimiento };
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
  console.log(
    `Servicio SOAP corriendo en http://localhost:${PORT}/ws/ventas-mantenimiento?wsdl (${
      USAR_BD ? "MySQL activo" : "modo sin BD"
    })`
  );
});
