-- ==========================================================
-- BASE DE DATOS: MOTORED 360
-- Archivo: 03_BASE_DATOS/motored360.sql
-- ==========================================================

DROP DATABASE IF EXISTS motored360;
CREATE DATABASE motored360 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE motored360;

-- 1. Tabla de roles
CREATE TABLE roles (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(30) NOT NULL UNIQUE,
    descripcion VARCHAR(150) NULL
) ENGINE=InnoDB;

-- 2. Tabla de usuarios (alineada con codigo tipo 'usr-1', 'vnd-1', 'tec-1')
CREATE TABLE usuarios (
    id VARCHAR(20) PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    email VARCHAR(120) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    rol_id INT NOT NULL,
    activo TINYINT(1) NOT NULL DEFAULT 1,
    creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_usuarios_rol FOREIGN KEY (rol_id) REFERENCES roles(id)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 3. Tabla de motocicletas (alineada con idVehiculo tipo 'VEH-01')
CREATE TABLE motocicletas (
    id VARCHAR(20) PRIMARY KEY,
    marca VARCHAR(60) NOT NULL,
    modelo VARCHAR(80) NOT NULL,
    cilindraje INT NOT NULL,
    anio INT NOT NULL,
    precio DECIMAL(12, 2) NOT NULL,
    stock INT NOT NULL DEFAULT 0,
    disponible TINYINT(1) NOT NULL DEFAULT 1,
    creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_moto_precio CHECK (precio >= 0),
    CONSTRAINT chk_moto_stock CHECK (stock >= 0)
) ENGINE=InnoDB;

-- 4. Tabla de clientes (alineada con idCliente tipo 'CLI-01')
CREATE TABLE clientes (
    id VARCHAR(20) PRIMARY KEY,
    documento VARCHAR(30) NOT NULL UNIQUE,
    nombre VARCHAR(120) NOT NULL,
    telefono VARCHAR(30) NOT NULL,
    email VARCHAR(120) NULL,
    direccion VARCHAR(150) NULL,
    creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 5. Tabla de ventas (campos alineados con RegistrarVentaRequest del WSDL)
CREATE TABLE ventas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    codigoVenta VARCHAR(30) NOT NULL UNIQUE,
    idVehiculo VARCHAR(20) NOT NULL,
    idCliente VARCHAR(20) NOT NULL,
    idVendedor VARCHAR(20) NOT NULL,
    montoTotal DECIMAL(12, 2) NOT NULL,
    moneda VARCHAR(10) NOT NULL DEFAULT 'COP',
    fechaVenta DATETIME NOT NULL,
    estado VARCHAR(30) NOT NULL DEFAULT 'REGISTRADA',
    CONSTRAINT fk_ventas_vehiculo FOREIGN KEY (idVehiculo) REFERENCES motocicletas(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_ventas_cliente FOREIGN KEY (idCliente) REFERENCES clientes(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_ventas_vendedor FOREIGN KEY (idVendedor) REFERENCES usuarios(id)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 6. Tabla de mantenimientos (campos alineados con RegistrarMantenimientoRequest del WSDL)
CREATE TABLE mantenimientos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    codigoOrden VARCHAR(30) NOT NULL UNIQUE,
    idVehiculo VARCHAR(20) NOT NULL,
    idTecnico VARCHAR(20) NOT NULL,
    tipoMantenimiento VARCHAR(50) NOT NULL,
    descripcion TEXT NULL,
    kilometraje INT NOT NULL DEFAULT 0,
    costo DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    fechaProgramada DATETIME NOT NULL,
    estado VARCHAR(30) NOT NULL DEFAULT 'PROGRAMADO',
    CONSTRAINT fk_mant_vehiculo FOREIGN KEY (idVehiculo) REFERENCES motocicletas(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_mant_tecnico FOREIGN KEY (idTecnico) REFERENCES usuarios(id)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- ==========================================================
-- DATOS DE PRUEBA (SEED)
-- Nota (SOLO DESARROLLO): los 3 usuarios usan la clave 123456. Se guardan como hashes bcrypt
-- (cada uno con su propia sal). Cambie estas claves antes de cualquier uso real.
-- ==========================================================

INSERT INTO roles (id, nombre, descripcion) VALUES
(1, 'ADMIN', 'Administrador del sistema con acceso total'),
(2, 'VENDEDOR', 'Asesor comercial encargado de clientes y ventas'),
(3, 'TECNICO', 'Tecnico de taller y mantenimiento posventa');

INSERT INTO usuarios (id, nombre, email, password_hash, rol_id) VALUES
('ADM-01', 'Admin Motored', 'admin@motored360.com', '$2b$10$uFZituFG9xpA38NcDoMdyesOHUDr21JXiuv.ICsAJHIFjIXbs5zzC', 1),
('VND-01', 'Carlos Vendedor', 'vendedor@motored360.com', '$2b$10$53deRIAA9NJ8uHYLK2zdtu1AT5fyocN9ETfJ4RjFFcafADTsE.y5y', 2),
('TEC-01', 'Julian Tecnico', 'tecnico@motored360.com', '$2b$10$PQI.cXh0oc3lxqrZRvF./ucxq9BznCLlFTUyN6BW.J3UVu9PbfzzW', 3);

INSERT INTO motocicletas (id, marca, modelo, cilindraje, anio, precio, stock, disponible) VALUES
('VEH-01', 'Yamaha', 'MT-03', 321, 2026, 28500000.00, 5, 1),
('VEH-02', 'Bajaj', 'Dominar 400', 373, 2026, 19800000.00, 8, 1),
('VEH-03', 'Suzuki', 'Gixxer SF 250', 249, 2025, 16900000.00, 4, 1);

INSERT INTO clientes (id, documento, nombre, telefono, email, direccion) VALUES
('CLI-01', '1094881122', 'Laura Gomez', '3105551234', 'laura.gomez@correo.com', 'Calle 10 # 5-20, Roldanillo'),
('CLI-02', '1112445566', 'Andres Morales', '3205559876', 'andres.morales@correo.com', 'Carrera 7 # 12-45, Zarzal');

INSERT INTO ventas (codigoVenta, idVehiculo, idCliente, idVendedor, montoTotal, moneda, fechaVenta, estado) VALUES
('VTA-1001', 'VEH-01', 'CLI-01', 'VND-01', 28500000.00, 'COP', '2026-12-01 10:30:00', 'REGISTRADA');

INSERT INTO mantenimientos (codigoOrden, idVehiculo, idTecnico, tipoMantenimiento, descripcion, kilometraje, costo, fechaProgramada, estado) VALUES
('MNT-1001', 'VEH-01', 'TEC-01', 'PREVENTIVO', 'Revision inicial de entrega y ajuste general', 0, 120000.00, '2026-12-10 09:00:00', 'PROGRAMADO');