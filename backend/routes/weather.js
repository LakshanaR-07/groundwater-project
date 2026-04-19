// backend/routes/weather.js
// Updated with real coordinates for all 32 Tamil Nadu districts from tnfull.csv

const express = require("express");
const axios   = require("axios");
const db      = require("../db/database");
const router  = express.Router();

// Real centroids computed from tnfull.csv
const COORDS = {
  "Ariyalur":        [11.1785, 79.2347],
  "Chennai":         [13.0602, 80.2601],
  "Coimbatore":      [10.9521, 76.9914],
  "Cuddalore":       [11.5160, 79.5892],
  "Dharmapuri":      [12.1052, 78.1518],
  "Dindigul":        [10.4260, 77.8850],
  "Erode":           [11.4058, 77.5268],
  "Kancheepuram":    [12.7194, 79.9860],
  "Kanniyakumari":   [ 8.2231, 77.3691],
  "Karur":           [10.9541, 78.0845],
  "Krishnagiri":     [12.5439, 78.1104],
  "Madurai":         [ 9.9567, 78.0728],
  "Nagapattinam":    [10.8592, 79.7482],
  "Namakkal":        [11.3477, 78.1135],
  "Perambalur":      [11.2412, 78.8683],
  "Pudukkottai":     [10.3573, 78.8749],
  "Ramanathapuram":  [ 9.3701, 78.7824],
  "Salem":           [11.6461, 78.1855],
  "Sivaganga":       [10.1694, 78.4349],
  "Thanjavur":       [10.8021, 79.2362],
  "The Nilgiris":    [11.4370, 76.6333],
  "Theni":           [ 9.9424, 77.4557],
  "Thiruvallur":     [13.1733, 79.9496],
  "Thiruvarur":      [10.7263, 79.5409],
  "Thoothukkudi":    [ 9.1143, 78.1418],
  "Tiruchirappalli": [10.8863, 78.5927],
  "Tirunelveli":     [ 8.7558, 77.5541],
  "Tiruppur":        [10.7580, 77.5181],
  "Tiruvannamalai":  [12.4254, 79.1622],
  "Vellore":         [12.8241, 79.0238],
  "Viluppuram":      [11.9310, 79.2661],
  "Virudhunagar":    [ 9.4967, 77.8647],
};

function buildUrl(lat, lon, params) {
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&${params}&timezone=Asia%2FKolkata`;
}

// ── GET /api/weather/live?district=Coimbatore ─────────────────────────────────
router.get("/live", async (req, res) => {
  const district = req.query.district || "Chennai";
  const coords   = COORDS[district] || COORDS["Chennai"];

  const url = buildUrl(coords[0], coords[1],
    "current=temperature_2m,precipitation,relative_humidity_2m,wind_speed_10m" +
    "&daily=precipitation_sum,temperature_2m_max,temperature_2m_min" +
    "&past_days=7&forecast_days=3"
  );

  try {
    const response = await axios.get(url, { timeout: 8000 });

    // Cache to DB
    try {
      const cur = response.data?.current || {};
      db.prepare("INSERT INTO weather_cache (district,temperature,precipitation,humidity) VALUES (?,?,?,?)")
        .run(district, cur.temperature_2m, cur.precipitation, cur.relative_humidity_2m);
    } catch (_) {}

    res.json(response.data);
  } catch (_) {
    // Return cached
    const cached = db.prepare(
      "SELECT * FROM weather_cache WHERE district=? ORDER BY fetched_at DESC LIMIT 1"
    ).get(district);
    if (cached) return res.json({ district, source:"cached", temperature:cached.temperature, precipitation:cached.precipitation, humidity:cached.humidity });
    res.json({ error:"Weather unavailable", district });
  }
});

// ── GET /api/weather/all ──────────────────────────────────────────────────────
// Returns weather for first 8 districts (to avoid rate limiting)
router.get("/all", async (req, res) => {
  const priority = ["Chennai","Coimbatore","Madurai","Salem","Cuddalore","Tiruppur","Vellore","Tiruchirappalli"];
  const result = {};

  for (const district of priority) {
    const coords = COORDS[district];
    if (!coords) continue;
    try {
      const url = buildUrl(coords[0], coords[1],
        "current=temperature_2m,precipitation&forecast_days=1"
      );
      const res2 = await axios.get(url, { timeout: 5000 });
      result[district] = res2.data;
    } catch (_) {
      result[district] = { error:"unavailable" };
    }
  }
  res.json(result);
});

// ── GET /api/weather/forecast?district=Madurai ────────────────────────────────
router.get("/forecast", async (req, res) => {
  const district = req.query.district || "Chennai";
  const coords   = COORDS[district] || COORDS["Chennai"];

  const url = buildUrl(coords[0], coords[1],
    "daily=precipitation_sum,temperature_2m_max,temperature_2m_min,et0_fao_evapotranspiration&forecast_days=7"
  );
  try {
    const response = await axios.get(url, { timeout: 8000 });
    res.json(response.data);
  } catch (err) {
    res.json({ error: err.message });
  }
});

// ── GET /api/weather/districts ────────────────────────────────────────────────
// Returns list of all districts with coordinates (for map/dropdown)
router.get("/districts", (req, res) => {
  res.json(
    Object.entries(COORDS).map(([name, [lat, lon]]) => ({ name, lat, lon }))
  );
});

// ── GET /api/weather/cached ───────────────────────────────────────────────────
router.get("/cached", (req, res) => {
  const rows = db.prepare(
    "SELECT district,temperature,precipitation,humidity,fetched_at FROM weather_cache GROUP BY district HAVING MAX(fetched_at)"
  ).all();
  res.json(rows);
});

module.exports = router;