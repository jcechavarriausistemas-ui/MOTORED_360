const { EventEmitter } = require("events");
const crypto = require("crypto");
const { IntegrationError } = require("../common");
const { prepararVenta } = require("./validacionVenta");

const TIMEOUT_REACCIONES_MS = 6000;

/**
 * Bus de Eventos para demostrar el patron de Coreografia (Coreografia de Eventos.png).
 * A diferencia de la Orquestacion, ningun coordinador controla paso a paso que ocurre despues:
 * cada servicio suscrito reacciona de forma asincrona al evento publicado ("VentaConfirmada")
 * y emite sus propios eventos de dominio ("InventarioActualizado", "RevisionProgramada").
 *
 * Seguridad: los tokens JWT NUNCA viajan dentro del evento (el historial es consultable por
 * HTTP). Se entregan a los suscriptores como segundo argumento (`contexto`), que no se guarda.
 */
class BusEventosMotored360 extends EventEmitter {
  constructor({ restClient, soapAdapter } = {}) {
    super();
    this.restClient = restClient;
    this.soapAdapter = soapAdapter;
    this.historial = [];
    this.maxHistorial = 100;
    this.suscriptoresActivos = false;
  }

  registrarEnHistorial(evento) {
    this.historial.push(evento);
    if (this.historial.length > this.maxHistorial) {
      this.historial.shift();
    }
    return evento;
  }

  publicarEvento(tipo, payload, origen = "sistema", contexto = {}) {
    const evento = {
      idEvento: `EVT-${Date.now()}-${crypto.randomInt(100, 999)}`,
      tipo,
      origen,
      fecha: new Date().toISOString(),
      payload,
    };
    this.registrarEnHistorial(evento);
    this.emit(tipo, evento, contexto);
    return evento;
  }

  obtenerHistorial(limite = 20) {
    const n = Math.max(1, Math.min(Number(limite) || 20, this.maxHistorial));
    return this.historial.slice(-n);
  }

  /**
   * Activa los suscriptores autonomos de la coreografia:
   * - Servicio Inventario (REST) escucha "VentaConfirmada" -> descuenta stock -> publica "InventarioActualizado"
   * - Servicio Mantenimiento (SOAP) escucha "VentaConfirmada" -> agenda revision -> publica "RevisionProgramada"
   */
  activarSuscriptoresCoreografia() {
    if (this.suscriptoresActivos) return;
    this.suscriptoresActivos = true;

    // Suscriptor 1: Inventario (REST)
    this.on("VentaConfirmada", async (evento, contexto = {}) => {
      const { modo, idVehiculo, cantidad = 1, codigoVenta } = evento.payload || {};
      if (modo !== "coreografia_autonoma" || !this.restClient) return;

      try {
        const resStock = await this.restClient.actualizarStockMotocicleta(
          idVehiculo,
          { cantidad: -Math.abs(cantidad) },
          contexto.tokenJwt
        );
        this.publicarEvento(
          "InventarioActualizado",
          {
            codigoVenta,
            idVehiculo,
            stockActual: resStock.stock,
            disponible: resStock.disponible,
            estado: "COMPLETADO",
          },
          "ServicioInventarioREST"
        );
      } catch (err) {
        this.publicarEvento(
          "InventarioActualizacionFallida",
          {
            codigoVenta,
            idVehiculo,
            codigoError: err.codigo || "ERROR_INVENTARIO",
            mensaje: err.message,
          },
          "ServicioInventarioREST"
        );
      }
    });

    // Suscriptor 2: Mantenimiento (SOAP)
    this.on("VentaConfirmada", async (evento, contexto = {}) => {
      const { modo, idVehiculo, codigoVenta, idTecnico, fechaProgramada } = evento.payload || {};
      if (modo !== "coreografia_autonoma" || !this.soapAdapter) return;

      const tokenParaSoap = contexto.tokenMantenimiento || contexto.tokenJwt;
      if (!idTecnico || !tokenParaSoap) {
        this.publicarEvento(
          "RevisionNoProgramada",
          {
            codigoVenta,
            idVehiculo,
            motivo: "No se suministro idTecnico/token autorizado para agendar revision.",
          },
          "ServicioMantenimientoSOAP"
        );
        return;
      }

      try {
        const fechaRevision =
          fechaProgramada || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

        const resMant = await this.soapAdapter.registrarMantenimiento(
          {
            idVehiculo,
            idTecnico,
            tipoMantenimiento: "PREVENTIVO",
            descripcion: `Primera revision de garantia por venta ${codigoVenta}`,
            kilometraje: 0,
            costo: 0,
            fechaProgramada: fechaRevision,
          },
          tokenParaSoap
        );

        this.publicarEvento(
          "RevisionProgramada",
          { codigoVenta, idVehiculo, codigoOrden: resMant.codigoOrden, estado: resMant.estado },
          "ServicioMantenimientoSOAP"
        );
      } catch (err) {
        this.publicarEvento(
          "RevisionProgramacionFallida",
          {
            codigoVenta,
            idVehiculo,
            codigoError: err.codigo || "ERROR_MANTENIMIENTO",
            mensaje: err.message,
          },
          "ServicioMantenimientoSOAP"
        );
      }
    });
  }

  /**
   * Dispara una coreografia completa esperando las reacciones asincronas de Inventario (REST)
   * y Mantenimiento (SOAP) sin coordinador centralizado.
   *
   * Antes de confirmar la venta se hace la MISMA validacion previa que en la orquestacion
   * (cliente, motocicleta, stock, monto, identidad), para no confirmar ventas imposibles.
   * La respuesta refleja el resultado real de las reacciones:
   *  - Inventario fallo o no respondio  -> error 502/504 (requiere compensacion/verificacion)
   *  - Revision no programada           -> 201 con `advertencias` (es un efecto secundario)
   */
  async ejecutarCoreografiaVenta(datosVenta = {}, tokenJwt) {
    this.activarSuscriptoresCoreografia();

    const { ventaPayload, cantidad } = await prepararVenta(
      { restClient: this.restClient },
      datosVenta,
      tokenJwt
    );

    const venta = await this.soapAdapter.registrarVenta(ventaPayload, tokenJwt);
    const { idVehiculo } = ventaPayload;

    const eventosEsperados = new Promise((resolve) => {
      const resultados = { inventario: null, mantenimiento: null };
      const limpiar = () => {
        this.off("InventarioActualizado", onInv);
        this.off("InventarioActualizacionFallida", onInv);
        this.off("RevisionProgramada", onMant);
        this.off("RevisionProgramacionFallida", onMant);
        this.off("RevisionNoProgramada", onMant);
        clearTimeout(timer);
      };
      const verificar = () => {
        if (resultados.inventario && resultados.mantenimiento) {
          limpiar();
          resolve(resultados);
        }
      };
      const onInv = (e) => {
        if (e.payload?.codigoVenta === venta.codigoVenta) {
          resultados.inventario = e;
          verificar();
        }
      };
      const onMant = (e) => {
        if (e.payload?.codigoVenta === venta.codigoVenta) {
          resultados.mantenimiento = e;
          verificar();
        }
      };

      this.on("InventarioActualizado", onInv);
      this.on("InventarioActualizacionFallida", onInv);
      this.on("RevisionProgramada", onMant);
      this.on("RevisionProgramacionFallida", onMant);
      this.on("RevisionNoProgramada", onMant);

      const timer = setTimeout(() => {
        limpiar();
        resolve(resultados);
      }, TIMEOUT_REACCIONES_MS);
    });

    const eventoRaiz = this.publicarEvento(
      "VentaConfirmada",
      {
        modo: "coreografia_autonoma",
        codigoVenta: venta.codigoVenta,
        idVehiculo,
        idCliente: ventaPayload.idCliente,
        cantidad,
        idTecnico: datosVenta.idTecnico,
        fechaProgramada: datosVenta.fechaProgramada,
      },
      "ServicioVentasSOAP",
      // Los tokens viajan solo en el contexto de la emision (no se guardan ni se exponen).
      { tokenJwt, tokenMantenimiento: datosVenta.tokenMantenimiento }
    );

    const reacciones = await eventosEsperados;

    const inv = reacciones.inventario;
    if (!inv) {
      throw new IntegrationError(
        504,
        "REACCION_INVENTARIO_SIN_RESPUESTA",
        `La venta ${venta.codigoVenta} se registro, pero el servicio de inventario no respondio a tiempo.`,
        { codigoVenta: venta.codigoVenta, idVehiculo, requiereVerificacion: true }
      );
    }
    if (inv.tipo === "InventarioActualizacionFallida") {
      this.publicarEvento(
        "VentaRequiereCompensacion",
        { codigoVenta: venta.codigoVenta, idVehiculo, cantidad, motivo: inv.payload.mensaje },
        "CoreografiaVentas"
      );
      throw new IntegrationError(
        502,
        "INCONSISTENCIA_INVENTARIO",
        `La venta ${venta.codigoVenta} se registro en SOAP, pero el inventario no se pudo actualizar: ${inv.payload.mensaje}`,
        {
          codigoVenta: venta.codigoVenta,
          idVehiculo,
          cantidadPendienteDescuento: cantidad,
          requiereCompensacion: true,
        }
      );
    }

    const advertencias = [];
    const mant = reacciones.mantenimiento;
    if (!mant) {
      advertencias.push({ codigo: "REVISION_SIN_RESPUESTA", mensaje: "El servicio de mantenimiento no respondio a tiempo." });
    } else if (mant.tipo !== "RevisionProgramada") {
      advertencias.push({
        codigo: mant.tipo === "RevisionNoProgramada" ? "REVISION_NO_PROGRAMADA" : "REVISION_FALLIDA",
        mensaje: mant.payload.motivo || mant.payload.mensaje,
      });
    }

    return {
      patron: "Coreografia de Eventos",
      estado: "CONFIRMADA",
      venta: { ...venta, ...ventaPayload, cantidad },
      eventoPublicado: eventoRaiz,
      reaccionesAsincronas: reacciones,
      advertencias,
    };
  }
}

module.exports = {
  BusEventosMotored360,
};
