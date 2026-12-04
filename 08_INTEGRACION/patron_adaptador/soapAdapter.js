const { IntegrationError } = require("../common");

const SOAP_NAMESPACE = "http://motored360.com/ws/ventas-mantenimiento";

const MAPA_HTTP_POR_CODIGO_SOAP = {
  TOKEN_AUSENTE: 401,
  TOKEN_INVALIDO: 401,
  ROL_NO_AUTORIZADO: 403,
  IDENTIDAD_NO_COINCIDE: 403,
  DATOS_INVALIDOS: 400,
  ERROR_INTERNO: 500,
};

function escaparXml(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function desescaparXml(valor) {
  return String(valor ?? "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extraerEtiquetaXml(xml, etiqueta) {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${etiqueta}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${etiqueta}>`,
    "i"
  );
  const match = regex.exec(xml);
  return match ? desescaparXml(match[1].trim()) : null;
}

function normalizarTokenSinBearer(tokenJwt) {
  if (!tokenJwt) return "";
  return String(tokenJwt).replace(/^Bearer\s+/i, "").trim();
}

/**
 * Patrón Adaptador:
 * Convierte peticiones JSON + JWT en sobres SOAP 1.1 XML con <ws:TokenHeader>
 * y traduce respuestas XML o <soap:Fault> (ErrorServicio) de vuelta a objetos JSON.
 */
class SoapVentasMantenimientoAdapter {
  constructor(opciones = {}) {
    this.soapUrl =
      opciones.soapUrl ||
      process.env.SOAP_URL ||
      "http://localhost:8000/ws/ventas-mantenimiento";
    this.namespace = opciones.namespace || SOAP_NAMESPACE;
    this.timeoutMs = opciones.timeoutMs || 8000;
  }

  construirSobreSoap(nombreOperacion, camposXml, tokenJwt) {
    const tokenLimpio = normalizarTokenSinBearer(tokenJwt);
    const cabeceraXml = tokenLimpio
      ? `  <soapenv:Header>\n    <ws:TokenHeader>${escaparXml(tokenLimpio)}</ws:TokenHeader>\n  </soapenv:Header>\n`
      : "";

    const elementos = Object.entries(camposXml)
      .map(([clave, valor]) => `      <ws:${clave}>${escaparXml(valor)}</ws:${clave}>`)
      .join("\n");

    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ws="${this.namespace}">\n` +
      cabeceraXml +
      `  <soapenv:Body>\n` +
      `    <ws:${nombreOperacion}Request>\n` +
      `${elementos}\n` +
      `    </ws:${nombreOperacion}Request>\n` +
      `  </soapenv:Body>\n` +
      `</soapenv:Envelope>`
    );
  }

  parsearSoapFault(xml) {
    const faultString = extraerEtiquetaXml(xml, "faultstring");
    const codigo = extraerEtiquetaXml(xml, "codigo");
    const mensaje = extraerEtiquetaXml(xml, "mensaje") || faultString;

    if (!faultString && !codigo) {
      return null;
    }

    const codigoNormalizado = codigo || "SOAP_FAULT";
    const status = MAPA_HTTP_POR_CODIGO_SOAP[codigoNormalizado] || 502;
    return new IntegrationError(
      status,
      codigoNormalizado,
      mensaje || "Error reportado por el servicio SOAP",
      { origen: "SOAP", faultstring: faultString || mensaje }
    );
  }

  async invocarOperacion(nombreOperacion, camposXml, tokenJwt) {
    const soapXml = this.construirSobreSoap(nombreOperacion, camposXml, tokenJwt);
    const soapAction = `${this.namespace}/${nombreOperacion}`;

    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), this.timeoutMs);

    let respuesta;
    let textoXml;
    try {
      respuesta = await fetch(this.soapUrl, {
        method: "POST",
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          SOAPAction: `"${soapAction}"`,
        },
        body: soapXml,
        signal: controlador.signal,
      });
      textoXml = await respuesta.text();
    } catch (err) {
      const esTimeout = err.name === "AbortError";
      throw new IntegrationError(
        502,
        esTimeout ? "SOAP_TIMEOUT" : "SOAP_NO_DISPONIBLE",
        esTimeout
          ? "El servicio SOAP tardo demasiado en responder."
          : "No fue posible comunicarse con el servicio SOAP de ventas y mantenimiento."
      );
    } finally {
      clearTimeout(temporizador);
    }

    if (textoXml.includes("Fault")) {
      const errorFault = this.parsearSoapFault(textoXml);
      if (errorFault) throw errorFault;
    }

    if (!respuesta.ok) {
      throw new IntegrationError(
        502,
        "SOAP_HTTP_ERROR",
        `El servicio SOAP respondio con estado HTTP ${respuesta.status}.`
      );
    }

    return textoXml;
  }

  async registrarVenta(datosVenta, tokenJwt) {
    const campos = {
      idVehiculo: datosVenta.idVehiculo,
      idCliente: datosVenta.idCliente,
      idVendedor: datosVenta.idVendedor,
      montoTotal: datosVenta.montoTotal,
      moneda: datosVenta.moneda || "COP",
      fechaVenta: datosVenta.fechaVenta || new Date().toISOString(),
    };

    const xmlRespuesta = await this.invocarOperacion("RegistrarVenta", campos, tokenJwt);

    const codigoVenta = extraerEtiquetaXml(xmlRespuesta, "codigoVenta");
    const estado = extraerEtiquetaXml(xmlRespuesta, "estado");
    const mensaje = extraerEtiquetaXml(xmlRespuesta, "mensaje");

    if (!codigoVenta || !estado) {
      throw new IntegrationError(
        502,
        "SOAP_RESPUESTA_INVALIDA",
        "La respuesta SOAP de RegistrarVenta no contiene los campos esperados."
      );
    }

    return { codigoVenta, estado, mensaje };
  }

  async registrarMantenimiento(datosMant, tokenJwt) {
    const campos = {
      idVehiculo: datosMant.idVehiculo,
      idTecnico: datosMant.idTecnico,
      tipoMantenimiento: datosMant.tipoMantenimiento || "PREVENTIVO",
      descripcion: datosMant.descripcion ?? "",
      kilometraje: datosMant.kilometraje ?? 0,
      costo: datosMant.costo ?? 0,
      fechaProgramada: datosMant.fechaProgramada || new Date().toISOString(),
    };

    const xmlRespuesta = await this.invocarOperacion(
      "RegistrarMantenimiento",
      campos,
      tokenJwt
    );

    const codigoOrden = extraerEtiquetaXml(xmlRespuesta, "codigoOrden");
    const estado = extraerEtiquetaXml(xmlRespuesta, "estado");
    const mensaje = extraerEtiquetaXml(xmlRespuesta, "mensaje");

    if (!codigoOrden || !estado) {
      throw new IntegrationError(
        502,
        "SOAP_RESPUESTA_INVALIDA",
        "La respuesta SOAP de RegistrarMantenimiento no contiene los campos esperados."
      );
    }

    return { codigoOrden, estado, mensaje };
  }
}

module.exports = {
  SoapVentasMantenimientoAdapter,
  SOAP_NAMESPACE,
  escaparXml,
  extraerEtiquetaXml,
};
