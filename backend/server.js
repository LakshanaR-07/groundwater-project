// backend/server.js
// Main entry point for the Node.js backend.
// Run with: node server.js   OR   npm start

require("dotenv").config();

const express  = require("express");
const cors     = require("cors");

// Import routes
const authRoutes     = require("./routes/auth");
const stationRoutes  = require("./routes/stations");
const predictRoutes  = require("./routes/predict");
const weatherRoutes  = require("./routes/weather");

const app  = express();
const PORT = process.env.PORT || 8080;

// ── Middleware ────────────────────────────────────────────────────────────────

// CORS — allow React dev server (no more "failed to fetch"!)
app.use(cors({
  origin: [
    "http://localhost:3000",
    "http://localhost:3001",
  ],
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-User-Email"],
  credentials: true,
}));

// Parse JSON request bodies
app.use(express.json());

// Log every request (helpful for debugging)
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────
app.use("/api/auth",     authRoutes);
app.use("/api/stations", stationRoutes);
app.use("/api/predict",  predictRoutes);
app.use("/api/weather",  weatherRoutes);

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    status:    "ok",
    server:    "Node.js",
    port:      PORT,
    timestamp: new Date().toISOString(),
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error("[Error]", err.message);
  res.status(500).json({ error: err.message });
});

// ── Start server ──────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log("=".repeat(50));
  console.log(`✓ Groundwater API running on http://localhost:${PORT}`);
  console.log(`✓ Frontend: http://localhost:3000`);
  console.log("=".repeat(50));
  console.log("Endpoints:");
  console.log("  POST /api/auth/login");
  console.log("  POST /api/auth/register");
  console.log("  GET  /api/stations");
  console.log("  GET  /api/stations/stats");
  console.log("  GET  /api/stations/map/pins");
  console.log("  POST /api/predict");
  console.log("  GET  /api/weather/live?district=Chennai");
  console.log("=".repeat(50));
});