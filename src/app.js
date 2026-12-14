const cors = require("cors");
const express = require("express");
const routes = require("./routes");
const billing = require("./controllers/billing.controller");

const app = express();

app.use(cors());
// Stripe signs the raw request body, so its webhook must come before the JSON parser
app.post("/webhooks/stripe", express.raw({ type: "application/json" }), billing.webhook);
app.use(express.json());

app.use(routes);

// Unknown routes
app.use((req, res) => {
  res.status(404).send({ message: "Route not found" });
});

module.exports = app;
