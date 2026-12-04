const { IntegrationError } = require("../common");
const { decodificarPayloadJwt, prepararVenta } = require("./validacionVenta");

/**
 * Orquestador de Procesos Empresariales (Secuencia deVenta Orquestada.png).
 * Controla de forma centralizada y secuencial la validacion previa, la reserva de inventario,
 * el registro de la venta en SOAP (via Adaptador) y la compensacion si algo falla.
 *
 * Orden del flujo (disenado para poder COMPENSAR):
 *   1-2. Validar cliente, motocicleta, stock, monto e identidad (solo lectura)
 *   3.   Reservar inventario en REST (descuento)
 *   4.   Registrar la venta en SOAP
 *        - Si SOAP falla -> se RESTITUYE el stock (compensacion) y se devuelve el error original.
 *        - Si ademas la restitucion falla -> 502 INCONSISTENCIA_INVENTARIO (requiere revision manual).
 */
class OrquestadorVentas {
  constructor({ restClient, soapAdapter, busEventos }) {
    this.restClient = restClient;
    this.soapAdapter = soapAdapter;
    this.busEventos = busEventos;
  }

  async ejecutarVentaOrquestada(datos = {}, tokenJwt) {
    // Pasos 1 y 2: validacion previa comun (tambien la usa la coreografia)
    const { ventaPayload, cantidad, cliente, motocicleta, stockActual, pasos } = await prepararVenta(
      { restClient: this.restClient },
      datos,
      tokenJwt
    );
    const { idVehiculo, idCliente, idVendedor, montoTotal } = ventaPayload;

    // Paso 3: reservar inventario. Si falla, no se llama a SOAP y no hay nada que compensar.
    const inventarioActualizado = await this.restClient.actualizarStockMotocicleta(
      idVehiculo,
      { cantidad: -cantidad },
      tokenJwt
    );
    pasos.push({
      paso: 3,
      servicio: "REST",
      accion: "PATCH /api/motocicletas/:id/stock",
      estado: "OK",
      stockRestante: inventarioActualizado.stock,
    });

    // Paso 4: registrar la venta en SOAP mediante el Patron Adaptador.
    let ventaSoap;
    try {
      ventaSoap = await this.soapAdapter.registrarVenta(ventaPayload, tokenJwt);
      pasos.push({
        paso: 4,
        servicio: "SOAP (via Adaptador)",
        accion: "RegistrarVenta",
        estado: "OK",
        codigoVenta: ventaSoap.codigoVenta,
      });
    } catch (errSoap) {
      // Compensacion: devolver al inventario lo que se reservo en el paso 3.
      try {
        await this.restClient.actualizarStockMotocicleta(idVehiculo, { cantidad }, tokenJwt);
      } catch (errCompensacion) {
        throw new IntegrationError(
          502,
          "INCONSISTENCIA_INVENTARIO",
          `La venta fallo en SOAP (${errSoap.message}) y no se pudo restituir el stock: ${errCompensacion.message}`,
          {
            idVehiculo,
            cantidadPendienteRestituir: cantidad,
            requiereCompensacionManual: true,
            causaOriginal: { codigo: errSoap.codigo, status: errSoap.status },
          }
        );
      }
      if (errSoap instanceof IntegrationError) {
        errSoap.detalles = { ...(errSoap.detalles || {}), stockRestituido: true };
      }
      throw errSoap;
    }

    // Eventos de dominio informativos (trazabilidad). Nunca incluyen tokens.
    const eventosEmitidos = [];
    if (this.busEventos) {
      eventosEmitidos.push(
        this.busEventos.publicarEvento(
          "VentaConfirmada",
          { modo: "orquestado", codigoVenta: ventaSoap.codigoVenta, idVehiculo, idCliente, cantidad, montoTotal },
          "OrquestadorVentas"
        ),
        this.busEventos.publicarEvento(
          "InventarioActualizado",
          {
            codigoVenta: ventaSoap.codigoVenta,
            idVehiculo,
            stockAnterior: stockActual,
            stockActual: inventarioActualizado.stock,
            disponible: inventarioActualizado.disponible,
          },
          "OrquestadorVentas"
        )
      );
    }

    return {
      mensaje: "Venta orquestada completada e inventario actualizado",
      venta: {
        ...ventaSoap,
        idVehiculo,
        idCliente,
        idVendedor,
        cantidad,
        montoTotal,
        moneda: ventaPayload.moneda,
        fechaVenta: ventaPayload.fechaVenta,
      },
      cliente: { id: cliente.id, nombre: cliente.nombre, documento: cliente.documento },
      motocicleta: { id: motocicleta.id, marca: motocicleta.marca, modelo: motocicleta.modelo },
      inventarioActualizado,
      pasos,
      eventosEmitidos: eventosEmitidos.map((e) => ({ idEvento: e.idEvento, tipo: e.tipo })),
    };
  }

  async ejecutarMantenimientoIntegrado(datos = {}, tokenJwt) {
    const pasos = [];
    const payloadToken = decodificarPayloadJwt(tokenJwt);

    const idVehiculo = datos.idVehiculo ? String(datos.idVehiculo).trim() : "";
    const idTecnico = datos.idTecnico
      ? String(datos.idTecnico).trim()
      : String(payloadToken.id || payloadToken.sub || "").trim();

    if (!idVehiculo || !idTecnico) {
      throw new IntegrationError(
        400,
        "DATOS_INCOMPLETOS",
        "Debe enviar idVehiculo e idTecnico (o un token con claim 'id')."
      );
    }

    // Paso 1: Verificar que la motocicleta exista en la API REST
    let motocicleta;
    try {
      motocicleta = await this.restClient.obtenerMotocicleta(idVehiculo, tokenJwt);
      pasos.push({ paso: 1, servicio: "REST", accion: "GET /api/motocicletas/:id", estado: "OK" });
    } catch (err) {
      if (err.status === 404) {
        throw new IntegrationError(
          404,
          "VEHICULO_NO_ENCONTRADO",
          `La motocicleta '${idVehiculo}' no existe en el inventario.`
        );
      }
      throw err;
    }

    // Paso 2: Registrar orden de mantenimiento en SOAP vía Adaptador
    const ordenSoap = await this.soapAdapter.registrarMantenimiento(
      {
        idVehiculo,
        idTecnico,
        tipoMantenimiento: datos.tipoMantenimiento || "PREVENTIVO",
        descripcion: datos.descripcion ?? "",
        kilometraje: datos.kilometraje ?? 0,
        costo: datos.costo ?? 0,
        fechaProgramada: datos.fechaProgramada || new Date().toISOString(),
      },
      tokenJwt
    );

    pasos.push({
      paso: 2,
      servicio: "SOAP (via Adaptador)",
      accion: "RegistrarMantenimiento",
      estado: "OK",
      codigoOrden: ordenSoap.codigoOrden,
    });

    const eventosEmitidos = [];
    if (this.busEventos) {
      eventosEmitidos.push(
        this.busEventos.publicarEvento(
          "RevisionProgramada",
          {
            codigoOrden: ordenSoap.codigoOrden,
            idVehiculo,
            idTecnico,
            tipoMantenimiento: datos.tipoMantenimiento || "PREVENTIVO",
          },
          "OrquestadorVentas"
        )
      );
    }

    return {
      mensaje: "Mantenimiento integrado registrado correctamente",
      mantenimiento: ordenSoap,
      motocicleta: {
        id: motocicleta.id,
        marca: motocicleta.marca,
        modelo: motocicleta.modelo,
      },
      pasos,
      eventosEmitidos: eventosEmitidos.map((e) => ({ idEvento: e.idEvento, tipo: e.tipo })),
    };
  }
}

module.exports = {
  OrquestadorVentas,
  decodificarPayloadJwt,
};
