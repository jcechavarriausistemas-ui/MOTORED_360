const { IntegrationError } = require("../common");

/**
 * Cliente HTTP ligero para comunicarse con la API REST (04_API_REST).
 * Propaga el token JWT en Authorization: Bearer <token> y normaliza errores.
 */
class RestClientesInventarioClient {
  constructor(opciones = {}) {
    this.baseUrl = (
      opciones.restUrl ||
      process.env.API_REST_URL ||
      "http://localhost:3000"
    ).replace(/\/+$/, "");
    this.timeoutMs = opciones.timeoutMs || 8000;
  }

  async solicitar(metodo, ruta, { tokenJwt, body } = {}) {
    const headers = {};
    if (tokenJwt) {
      const limpio = String(tokenJwt).replace(/^Bearer\s+/i, "").trim();
      if (limpio) {
        headers.Authorization = `Bearer ${limpio}`;
      }
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), this.timeoutMs);

    let respuesta;
    let payload = null;
    try {
      respuesta = await fetch(`${this.baseUrl}${ruta}`, {
        method: metodo,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controlador.signal,
      });

      const texto = await respuesta.text();
      if (texto) {
        try {
          payload = JSON.parse(texto);
        } catch {
          payload = { error: texto };
        }
      }
    } catch (err) {
      const esTimeout = err.name === "AbortError";
      throw new IntegrationError(
        502,
        esTimeout ? "REST_TIMEOUT" : "REST_NO_DISPONIBLE",
        esTimeout
          ? "La API REST tardo demasiado en responder."
          : "No fue posible comunicarse con la API REST de inventario y clientes."
      );
    } finally {
      clearTimeout(temporizador);
    }

    if (!respuesta.ok) {
      const mensaje =
        (payload && (payload.error || payload.mensaje)) ||
        `Error HTTP ${respuesta.status} al consultar la API REST`;
      const codigo =
        (payload && payload.codigo) ||
        (respuesta.status === 404
          ? "RECURSO_NO_ENCONTRADO"
          : respuesta.status === 401
          ? "NO_AUTENTICADO"
          : respuesta.status === 403
          ? "NO_AUTORIZADO"
          : respuesta.status === 409
          ? "CONFLICTO_REST"
          : "ERROR_REST");
      throw new IntegrationError(respuesta.status, codigo, mensaje, {
        origen: "REST",
        ruta,
      });
    }

    return payload;
  }

  login(credenciales) {
    return this.solicitar("POST", "/api/auth/login", { body: credenciales });
  }

  listarMotocicletas(tokenJwt) {
    return this.solicitar("GET", "/api/motocicletas", { tokenJwt });
  }

  obtenerMotocicleta(idVehiculo, tokenJwt) {
    return this.solicitar(
      "GET",
      `/api/motocicletas/${encodeURIComponent(idVehiculo)}`,
      { tokenJwt }
    );
  }

  actualizarStockMotocicleta(idVehiculo, ajuste, tokenJwt) {
    return this.solicitar(
      "PATCH",
      `/api/motocicletas/${encodeURIComponent(idVehiculo)}/stock`,
      { tokenJwt, body: ajuste }
    );
  }

  listarClientes(tokenJwt) {
    return this.solicitar("GET", "/api/clientes", { tokenJwt });
  }

  obtenerCliente(idCliente, tokenJwt) {
    return this.solicitar(
      "GET",
      `/api/clientes/${encodeURIComponent(idCliente)}`,
      { tokenJwt }
    );
  }
}

module.exports = {
  RestClientesInventarioClient,
};
