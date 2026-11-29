CREATE DATABASE IF NOT EXISTS agrocusco_pagos;
USE agrocusco_pagos;

CREATE TABLE IF NOT EXISTS pagos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    pedido_id INT NOT NULL,
    monto DECIMAL(10, 2) NOT NULL,
    metodo ENUM('yape', 'plin', 'tarjeta', 'contra_entrega') NOT NULL,
    estado ENUM('pendiente', 'confirmado', 'fallido', 'reembolsado') DEFAULT 'pendiente',
    codigo_operacion VARCHAR(100) NULL,
    creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
