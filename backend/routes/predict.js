// backend/routes/predict.js
const express = require("express");
const axios   = require("axios");
const db      = require("../db/database");
const router  = express.Router();

const PYTHON_URL = () => process.env.PYTHON_SERVER_URL || "http://localhost:5001";

// ── POST /api/predict ─────────────────────────────────────────────────────────
// Body: { model, district, year, month, quarter, day_of_year,
//         level_diff, lag1, lag2, lag3, rolling_mean3 }
router.post("/", async (req, res) => {
  try {
    const response = await axios.post(`${PYTHON_URL()}/predict`, req.body, {
      timeout: 10000,  // 10 second timeout
    });

    // Log prediction to DB
    try {
      const b = req.body;
      db.prepare(`
        INSERT INTO prediction_logs
          (model_name, district, predicted_level,
           input_lag1, input_lag2, input_lag3, input_level_diff,
           input_year, input_month, requested_by)
        VALUES (?,?,?,?,?,?,?,?,?,?)
      `).run(
        b.model || "unknown",
        b.district || "unknown",
        response.data.prediction,
        b.lag1, b.lag2, b.lag3, b.level_diff,
        b.year, b.month,
        req.headers["x-user-email"] || "anonymous"
      );
    } catch (_) {}  // Don't fail if logging fails

    res.json(response.data);

  } catch (err) {
    if (err.code === "ECONNREFUSED" || err.code === "ECONNRESET") {
      return res.status(503).json({
        error: "Python ML server is not running.",
        hint:  "cd ml && python predict_server.py",
        port:  5001,
      });
    }
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/predict/all — run all 5 models at once ─────────────────────────
router.post("/all", async (req, res) => {
  try {
    const response = await axios.post(`${PYTHON_URL()}/predict/all`, req.body, {
      timeout: 15000,
    });
    res.json(response.data);
  } catch (err) {
    if (err.code === "ECONNREFUSED") {
      return res.status(503).json({ error: "Python server offline. Run: python predict_server.py" });
    }
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/predict/health ───────────────────────────────────────────────────
router.get("/health", async (req, res) => {
  try {
    const response = await axios.get(`${PYTHON_URL()}/health`, { timeout: 5000 });
    res.json(response.data);
  } catch (_) {
    res.json({ status: "offline", message: "Run: cd ml && python predict_server.py" });
  }
});

// ── GET /api/predict/models ───────────────────────────────────────────────────
router.get("/models", async (req, res) => {
  try {
    const response = await axios.get(`${PYTHON_URL()}/models`, { timeout: 5000 });
    res.json(response.data);
  } catch (_) {
    // Return static metrics if Python is offline
    res.json({
      models: [
        { id:"lstm",    name:"LSTM",      pcc:0.999, nse:0.998, r2:0.998, rmse:0.348 },
        { id:"narx",    name:"NARX",      pcc:1.000, nse:1.000, r2:1.000, rmse:0.039 },
        { id:"xgboost", name:"XGBoost",   pcc:0.976, nse:0.952, r2:0.952, rmse:1.706 },
        { id:"elm",     name:"ELM",       pcc:0.996, nse:0.992, r2:0.992, rmse:0.701 },
        { id:"eof",     name:"EOF+Ridge", pcc:0.453, nse:0.201, r2:0.201, rmse:6.939 },
      ],
    });
  }
});

// ── GET /api/predict/history ──────────────────────────────────────────────────
router.get("/history", (req, res) => {
  const email = req.query.email;
  let rows;
  if (email) {
    rows = db.prepare("SELECT * FROM prediction_logs WHERE requested_by = ? ORDER BY predicted_at DESC").all(email);
  } else {
    rows = db.prepare("SELECT * FROM prediction_logs ORDER BY predicted_at DESC LIMIT 50").all();
  }
  res.json(rows);
});

// ── GET /api/predict/usage ────────────────────────────────────────────────────
router.get("/usage", (req, res) => {
  const rows = db.prepare("SELECT model_name, COUNT(*) as count FROM prediction_logs GROUP BY model_name").all();
  const result = {};
  rows.forEach(r => { result[r.model_name] = r.count; });
  res.json(result);
});

module.exports = router;