const http = require("http");
const path = require("path");
const { cargarEnv, IntegrationError } = require("../common");
const { FachadaMotored360 } = require("./fachadaService");

cargarEnv(path.join(__dirname, "../.env"));

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function enviarJson(res, status, payload) {
  const cuerpo = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(cuerpo);
}

function leerJsonBody(req) {
  return new Promise((resolve, reject) => {
    let acumulado = "";
    let tamano = 0;

    req.on("data", (chunk) => {
      tamano += chunk.length;
      if (tamano > MAX_BODY_BYTES) {
        reject(
          new IntegrationError(
            413,
            "PAYLOAD_DEMASIADO_GRANDE",
            "El cuerpo de la peticion supera el limite permitido."
          )
        );
        req.destroy();
        return;
      }
      acumulado += chunk.toString("utf8");
    });

    req.on("end", () => {
      if (!acumulado.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(acumulado));
      } catch {
        reject(
          new IntegrationError(
            400,
            "JSON_INVALIDO",
            "El cuerpo de la peticion no es un JSON valido."
          )
        );
      }
    });

    req.on("error", () => {
      reject(
        new IntegrationError(
          400,
          "ERROR_LECTURA_BODY",
          "No se pudo leer el cuerpo de la peticion."
        )
      );
    });
  });
}

function extraerBearerToken(req, { obligatorio = true } = {}) {
  const authHeader = req.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const token = match ? match[1].trim() : "";
  if (obligatorio && !token) {
    throw new IntegrationError(
      401,
      "TOKEN_AUSENTE",
      "Debe enviar el encabezado Authorization: Bearer <token>."
    );
  }
  return token;
}

function crearServidorFachada(opciones = {}) {
  const fachada = opciones.fachada || new FachadaMotored360(opciones);

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      });
      res.end();
      return;
    }

    const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = urlObj.pathname;

    try {
      // Healthcheck
      if (
        req.method === "GET" &&
        (pathname === "/health" || pathname === "/api/integracion/health")
      ) {
        return enviarJson(res, 200, fachada.estadoServicio());
      }

      // Login unificado
      if (req.method === "POST" && pathname === "/api/integracion/login") {
        const body = await leerJsonBody(req);
        const resultado = await fachada.iniciarSesion(body);
        return enviarJson(res, 200, resultado);
      }

      // Catálogo de motocicletas (público en REST, reenvía token si existe)
      if (req.method === "GET" && pathname === "/api/integracion/catalogo") {
        const token = extraerBearerToken(req, { obligatorio: false });
        const motos = await fachada.obtenerCatalogo(token);
        return enviarJson(res, 200, motos);
      }

      const matchMoto = /^\/api\/integracion\/catalogo\/([^/]+)$/.exec(pathname);
      if (req.method === "GET" && matchMoto) {
        const token = extraerBearerToken(req, { obligatorio: false });
        const moto = await fachada.obtenerMotocicleta(
          decodeURIComponent(matchMoto[1]),
          token
        );
        return enviarJson(res, 200, moto);
      }

      // Clientes (requiere JWT)
      if (req.method === "GET" && pathname === "/api/integracion/clientes") {
        const token = extraerBearerToken(req);
        const clientes = await fachada.obtenerClientes(token);
        return enviarJson(res, 200, clientes);
      }

      const matchCliente = /^\/api\/integracion\/clientes\/([^/]+)$/.exec(pathname);
      if (req.method === "GET" && matchCliente) {
        const token = extraerBearerToken(req);
        const cliente = await fachada.obtenerCliente(
          decodeURIComponent(matchCliente[1]),
          token
        );
        return enviarJson(res, 200, cliente);
      }

      // Venta Orquestada (ruta exacta del diagrama de secuencia + alias bajo /api/integracion)
      if (
        req.method === "POST" &&
        (pathname === "/ventas-integradas" || pathname === "/api/integracion/ventas")
      ) {
        const token = extraerBearerToken(req);
        const body = await leerJsonBody(req);
        const resultado = await fachada.registrarVentaIntegrada(body, token);
        return enviarJson(res, 201, resultado);
      }

      // Mantenimiento Integrado (orquestado REST + SOAP)
      if (
        req.method === "POST" &&
        (pathname === "/mantenimientos-integrados" ||
          pathname === "/api/integracion/mantenimientos")
      ) {
        const token = extraerBearerToken(req);
        const body = await leerJsonBody(req);
        const resultado = await fachada.registrarMantenimientoIntegrado(body, token);
        return enviarJson(res, 201, resultado);
      }

      // Demostración de Coreografía de Eventos
      if (
        req.method === "POST" &&
        pathname === "/api/integracion/coreografia/venta"
      ) {
        const token = extraerBearerToken(req);
        const body = await leerJsonBody(req);
        const resultado = await fachada.ejecutarVentaCoreografiada(body, token);
        return enviarJson(res, 201, resultado);
      }

      // Historial del bus de eventos
      if (req.method === "GET" && pathname === "/api/integracion/eventos") {
        extraerBearerToken(req);
        const limite = urlObj.searchParams.get("limite") || 20;
        const eventos = fachada.obtenerEventos(limite);
        return enviarJson(res, 200, { total: eventos.length, eventos });
      }

      return enviarJson(res, 404, {
        error: "Ruta no encontrada en la capa de integracion",
        codigo: "RUTA_NO_ENCONTRADA",
      });
    } catch (err) {
      if (err instanceof IntegrationError) {
        return enviarJson(res, err.status, err.toJSON());
      }
      console.error("Error inesperado en FachadaMotored360:", err);
      return enviarJson(res, 500, {
        error: "Error interno en la capa de integracion",
        codigo: "ERROR_INTERNO",
      });
    }
  });

  return server;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 4000);
  const server = crearServidorFachada();
  server.listen(PORT, () => {
    console.log(`Capa de integracion (Fachada) corriendo en http://localhost:${PORT}`);
    console.log(`  - API REST configurada: ${process.env.API_REST_URL || "http://localhost:3000"}`);
    console.log(
      `  - API SOAP configurada: ${
        process.env.SOAP_URL || "http://localhost:8000/ws/ventas-mantenimiento"
      }`
    );
  });
}

module.exports = {
  crearServidorFachada,
};
