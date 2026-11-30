require("dotenv").config();
const http = require("http");
const fs = require("fs");
const path = require("path");
const soap = require("soap");
const jwt = require("jsonwebtoken");

const PORT = process.env.PORT || 8000;
const JWT_SECRET = process.env.JWT_SECRET || "motored360_secreto_dev";

function validarToken(token) {
  if (!token) {
    throw new Error("Token ausente en la cabecera SOAP (TokenHeader).");
  }
  const limpio = String(token).replace(/^Bearer\s+/i, "").trim();
  return jwt.verify(limpio, JWT_SECRET);
}

function autorizarOperacion(payload, operacion) {
  const permisos = {
    RegistrarVenta: ["ADMIN", "VENDEDOR"],
    RegistrarMantenimiento: ["ADMIN", "TECNICO", "ASESOR"],
  };
  const permitidos = permisos[operacion] || [];
  if (payload.rol && !permitidos.includes(payload.rol)) {
    throw new Error(`El rol '${payload.rol}' no esta autorizado para ${operacion}.`);
  }
}

function ejecutarConAuth(operacion, handler) {
  return async (args, _cb, soapHeader) => {
    try {
      const token = soapHeader?.TokenHeader;
      const payload = validarToken(token);
      autorizarOperacion(payload, operacion);
      return await handler(args, payload);
    } catch (err) {
      throw {
        Fault: {
          faultcode: "Client",
          faultstring: err.message || "Token invalido o expirado",
        },
      };
    }
  };
}

const service = {
  VentasMantenimientoService: {
    VentasMantenimientoPort: {
      RegistrarVenta: ejecutarConAuth("RegistrarVenta", async (args) => ({
        codigoVenta: `VTA-${Date.now()}`,
        estado: "REGISTRADA",
        mensaje: `Venta registrada para el vehiculo ${args.idVehiculo}`,
      })),

      RegistrarMantenimiento: ejecutarConAuth("RegistrarMantenimiento", async (args) => ({
        codigoOrden: `MNT-${Date.now()}`,
        estado: "PROGRAMADO",
        mensaje: `Mantenimiento (${args.tipoMantenimiento}) programado para ${args.idVehiculo}`,
      })),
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