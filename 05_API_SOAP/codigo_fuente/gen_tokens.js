require("dotenv").config();
const jwt = require("jsonwebtoken");
console.log("VENDEDOR:\n" + jwt.sign({ id: "VND-01", rol: "VENDEDOR" }, process.env.JWT_SECRET, { expiresIn: "2h" }));
console.log("\nTECNICO:\n" + jwt.sign({ id: "TEC-01", rol: "TECNICO" }, process.env.JWT_SECRET, { expiresIn: "2h" }));
