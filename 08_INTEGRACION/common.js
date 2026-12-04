const fs = require("fs");
const path = require("path");

/**
 * Carga variables desde un archivo .env simple sin requerir dependencias externas.
 * Respeta las variables ya definidas en process.env.
 */
function cargarEnv(rutaArchivo) {
  if (!rutaArchivo || !fs.existsSync(rutaArchivo)) return;
  const contenido = fs.readFileSync(rutaArchivo, "utf8");
  for (const lineaCruda of contenido.split(/\r?\n/)) {
    const linea = lineaCruda.trim();
    if (!linea || linea.startsWith("#")) continue;
    const idx = linea.indexOf("=");
    if (idx === -1) continue;
    const clave = linea.slice(0, idx).trim();
    let valor = linea.slice(idx + 1).trim();
    if (
      (valor.startsWith('"') && valor.endsWith('"')) ||
      (valor.startsWith("'") && valor.endsWith("'"))
    ) {
      valor = valor.slice(1, -1);
    }
    if (clave && process.env[clave] === undefined) {
      process.env[clave] = valor;
    }
  }
}

class IntegrationError extends Error {
  constructor(status, codigo, mensaje, detalles = null) {
    super(mensaje);
    this.name = "IntegrationError";
    this.status = status;
    this.codigo = codigo;
    this.detalles = detalles;
  }

  toJSON() {
    const body = {
      error: this.message,
      codigo: this.codigo,
    };
    if (this.detalles) {
      body.detalles = this.detalles;
    }
    return body;
  }
}

module.exports = {
  cargarEnv,
  IntegrationError,
};
