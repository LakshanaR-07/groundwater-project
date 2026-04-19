// backend/routes/stations.js
const express = require("express");
const db      = require("../db/database");
const router  = express.Router();

// ── Helper ────────────────────────────────────────────────────────────────────
const round = (v) => v !== null && v !== undefined ? Math.round(v * 100) / 100 : null;

// ── GET /api/stations  (paginated) ───────────────────────────────────────────
router.get("/", (req, res) => {
  const page  = parseInt(req.query.page  || 0);
  const size  = parseInt(req.query.size  || 100);
  const offset = page * size;
  const rows  = db.prepare("SELECT * FROM stations LIMIT ? OFFSET ?").all(size, offset);
  const total = db.prepare("SELECT COUNT(*) as c FROM stations").get().c;
  res.json({ content: rows, totalElements: total, page, size });
});

// ── GET /api/stations/states ──────────────────────────────────────────────────
router.get("/states", (req, res) => {
  const rows = db.prepare("SELECT DISTINCT state_name FROM stations WHERE state_name IS NOT NULL ORDER BY state_name").all();
  res.json(rows.map(r => r.state_name));
});

// ── GET /api/stations/districts ──────────────────────────────────────────────
router.get("/districts", (req, res) => {
  const rows = db.prepare("SELECT DISTINCT district_name FROM stations ORDER BY district_name").all();
  res.json(rows.map(r => r.district_name));
});

// ── GET /api/stations/districts/state/:state ─────────────────────────────────
router.get("/districts/state/:state", (req, res) => {
  const rows = db.prepare("SELECT DISTINCT district_name FROM stations WHERE state_name = ? ORDER BY district_name").all(req.params.state);
  res.json(rows.map(r => r.district_name));
});

// ── GET /api/stations/basins ──────────────────────────────────────────────────
router.get("/basins", (req, res) => {
  const rows = db.prepare("SELECT DISTINCT basin FROM stations WHERE basin IS NOT NULL ORDER BY basin").all();
  res.json(rows.map(r => r.basin));
});

// ── GET /api/stations/regions ─────────────────────────────────────────────────
router.get("/regions", (req, res) => {
  const rows = db.prepare("SELECT DISTINCT region FROM stations WHERE region IS NOT NULL ORDER BY region").all();
  res.json(rows.map(r => r.region));
});

// ── GET /api/stations/stats ───────────────────────────────────────────────────
router.get("/stats", (req, res) => {
  const total      = db.prepare("SELECT COUNT(*) as c FROM stations").get().c;
  const states     = db.prepare("SELECT COUNT(DISTINCT state_name) as c FROM stations").get().c;
  const districts  = db.prepare("SELECT COUNT(DISTINCT district_name) as c FROM stations").get().c;
  const basins     = db.prepare("SELECT COUNT(DISTINCT basin) as c FROM stations").get().c;
  const avgLevel   = db.prepare("SELECT AVG(current_level) as v FROM stations").get().v;
  const maxLevel   = db.prepare("SELECT MAX(current_level) as v FROM stations").get().v;
  const minLevel   = db.prepare("SELECT MIN(current_level) as v FROM stations WHERE current_level > 0").get().v;
  const declining  = db.prepare("SELECT COUNT(*) as c FROM stations WHERE level_diff < 0").get().c;
  const critical   = db.prepare("SELECT COUNT(*) as c FROM stations WHERE wsdi_class IN ('Severe','Extreme')").get().c;

  const wsdiDist = db.prepare("SELECT wsdi_class, COUNT(*) as c FROM stations GROUP BY wsdi_class").all();
  const byDist   = {};
  wsdiDist.forEach(r => { byDist[r.wsdi_class] = r.c; });

  const byRegion = db.prepare("SELECT region, AVG(current_level) as avg, COUNT(*) as c FROM stations GROUP BY region").all();
  const regionStats = {};
  byRegion.forEach(r => {
    regionStats[r.region] = { avgLevel: round(r.avg), count: r.c };
  });

  res.json({
    totalRecords:      total,
    totalStates:       states,
    totalDistricts:    districts,
    totalBasins:       basins,
    nationalAvgLevel:  round(avgLevel),
    nationalMaxLevel:  round(maxLevel),
    nationalMinLevel:  round(minLevel),
    decliningStations: declining,
    criticalStations:  critical,
    wsdiDistribution:  byDist,
    byRegion:          regionStats,
  });
});

// ── GET /api/stations/stats/state/:state ──────────────────────────────────────
router.get("/stats/state/:state", (req, res) => {
  const { state } = req.params;
  const total     = db.prepare("SELECT COUNT(*) as c FROM stations WHERE state_name = ?").get(state).c;
  const avgLevel  = db.prepare("SELECT AVG(current_level) as v FROM stations WHERE state_name = ?").get(state).v;
  const declining = db.prepare("SELECT COUNT(*) as c FROM stations WHERE state_name = ? AND level_diff < 0").get(state).c;
  const alerts    = db.prepare("SELECT COUNT(*) as c FROM stations WHERE state_name = ? AND wsdi_class IN ('Moderate','Severe','Extreme')").get(state).c;
  const districts = db.prepare("SELECT DISTINCT district_name FROM stations WHERE state_name = ? ORDER BY district_name").all(state).map(r => r.district_name);

  const wsdiRows  = db.prepare("SELECT district_name, wsdi_class, COUNT(*) as c FROM stations WHERE state_name = ? GROUP BY district_name, wsdi_class ORDER BY district_name").all(state);
  const wsdiSummary = {};
  wsdiRows.forEach(r => {
    if (!wsdiSummary[r.district_name]) wsdiSummary[r.district_name] = {};
    wsdiSummary[r.district_name][r.wsdi_class] = r.c;
  });

  const trendRows = db.prepare("SELECT SUBSTR(date,1,4) as yr, AVG(current_level) as avg FROM stations WHERE state_name = ? GROUP BY yr ORDER BY yr").all(state);

  res.json({
    state, totalRecords: total, districts,
    avgLevel: round(avgLevel), decliningCount: declining,
    alerts, wsdiSummary,
    yearTrend: trendRows.map(r => ({ year: r.yr, level: round(r.avg) })),
  });
});

// ── GET /api/stations/alerts ──────────────────────────────────────────────────
router.get("/alerts", (req, res) => {
  const rows = db.prepare("SELECT * FROM stations WHERE wsdi_class IN ('Moderate','Severe','Extreme') ORDER BY wsdi ASC").all();
  res.json(rows);
});

// ── GET /api/stations/alerts/state/:state ─────────────────────────────────────
router.get("/alerts/state/:state", (req, res) => {
  const rows = db.prepare("SELECT * FROM stations WHERE state_name = ? AND wsdi_class IN ('Moderate','Severe','Extreme') ORDER BY wsdi ASC").all(req.params.state);
  res.json(rows);
});

// ── GET /api/stations/critical ────────────────────────────────────────────────
router.get("/critical", (req, res) => {
  const rows = db.prepare("SELECT * FROM stations WHERE wsdi_class IN ('Severe','Extreme') ORDER BY wsdi ASC").all();
  res.json(rows);
});

// ── GET /api/stations/latest ──────────────────────────────────────────────────
router.get("/latest", (req, res) => {
  const rows = db.prepare(`
    SELECT s.* FROM stations s
    INNER JOIN (
      SELECT state_name, district_name, MAX(date) as max_date
      FROM stations GROUP BY state_name, district_name
    ) latest ON s.state_name = latest.state_name
           AND s.district_name = latest.district_name
           AND s.date = latest.max_date
  `).all();
  res.json(rows);
});

// ── GET /api/stations/latest/state/:state ─────────────────────────────────────
router.get("/latest/state/:state", (req, res) => {
  const rows = db.prepare(`
    SELECT s.* FROM stations s
    INNER JOIN (
      SELECT district_name, MAX(date) as max_date
      FROM stations WHERE state_name = ? GROUP BY district_name
    ) latest ON s.district_name = latest.district_name AND s.date = latest.max_date
    WHERE s.state_name = ?
  `).all(req.params.state, req.params.state);
  res.json(rows);
});

// ── GET /api/stations/trend ───────────────────────────────────────────────────
router.get("/trend", (req, res) => {
  const rows = db.prepare("SELECT SUBSTR(date,1,4) as year, AVG(current_level) as level FROM stations GROUP BY year ORDER BY year").all();
  res.json(rows.map(r => ({ year: r.year, level: round(r.level) })));
});

// ── GET /api/stations/trend/state/:state ──────────────────────────────────────
router.get("/trend/state/:state", (req, res) => {
  const rows = db.prepare("SELECT SUBSTR(date,1,4) as year, AVG(current_level) as level FROM stations WHERE state_name = ? GROUP BY year ORDER BY year").all(req.params.state);
  res.json(rows.map(r => ({ year: r.year, level: round(r.level) })));
});

// ── GET /api/stations/trend/by-state ──────────────────────────────────────────
router.get("/trend/by-state", (req, res) => {
  const rows = db.prepare("SELECT state_name, SUBSTR(date,1,4) as year, AVG(current_level) as level FROM stations GROUP BY state_name, year ORDER BY state_name, year").all();
  res.json(rows.map(r => ({ state: r.state_name, year: r.year, level: round(r.level) })));
});

// ── GET /api/stations/wsdi/distribution ───────────────────────────────────────
router.get("/wsdi/distribution", (req, res) => {
  const rows = db.prepare("SELECT wsdi_class, COUNT(*) as count FROM stations GROUP BY wsdi_class").all();
  const result = {};
  rows.forEach(r => { result[r.wsdi_class] = r.count; });
  res.json(result);
});

// ── GET /api/stations/wsdi/by-state ───────────────────────────────────────────
router.get("/wsdi/by-state", (req, res) => {
  const rows = db.prepare("SELECT state_name, wsdi_class, COUNT(*) as count FROM stations GROUP BY state_name, wsdi_class ORDER BY state_name").all();
  const result = {};
  rows.forEach(r => {
    if (!result[r.state_name]) result[r.state_name] = {};
    result[r.state_name][r.wsdi_class] = r.count;
  });
  res.json(result);
});

// ── GET /api/stations/wsdi/by-region ──────────────────────────────────────────
router.get("/wsdi/by-region", (req, res) => {
  const rows = db.prepare("SELECT region, wsdi_class, COUNT(*) as count FROM stations GROUP BY region, wsdi_class ORDER BY region").all();
  const result = {};
  rows.forEach(r => {
    if (!result[r.region]) result[r.region] = {};
    result[r.region][r.wsdi_class] = r.count;
  });
  res.json(result);
});

// ── GET /api/stations/wsdi/national ───────────────────────────────────────────
router.get("/wsdi/national", (req, res) => {
  const rows = db.prepare("SELECT state_name, district_name, wsdi_class, COUNT(*) as count FROM stations GROUP BY state_name, district_name, wsdi_class ORDER BY state_name, district_name").all();
  const result = {};
  rows.forEach(r => {
    if (!result[r.state_name]) result[r.state_name] = {};
    if (!result[r.state_name][r.district_name]) result[r.state_name][r.district_name] = {};
    result[r.state_name][r.district_name][r.wsdi_class] = r.count;
  });
  res.json(result);
});

// ── GET /api/stations/wsdi/state/:state ───────────────────────────────────────
router.get("/wsdi/state/:state", (req, res) => {
  const rows = db.prepare("SELECT district_name, wsdi_class, COUNT(*) as count FROM stations WHERE state_name = ? GROUP BY district_name, wsdi_class ORDER BY district_name").all(req.params.state);
  const result = {};
  rows.forEach(r => {
    if (!result[r.district_name]) result[r.district_name] = {};
    result[r.district_name][r.wsdi_class] = r.count;
  });
  res.json(result);
});

// ── GET /api/stations/map/pins ────────────────────────────────────────────────
router.get("/map/pins", (req, res) => {
  const rows = db.prepare(`
    SELECT state_name, district_name,
           AVG(latitude) as lat, AVG(longitude) as lon,
           AVG(current_level) as avg_level,
           AVG(wsdi) as avg_wsdi,
           wsdi_class
    FROM stations
    GROUP BY state_name, district_name
    ORDER BY state_name, district_name
  `).all();
  res.json(rows.map(r => ({
    state:     r.state_name,
    district:  r.district_name,
    lat:       round(r.lat),
    lon:       round(r.lon),
    avgLevel:  round(r.avg_level),
    wsdi:      round(r.avg_wsdi),
    wsdiClass: r.wsdi_class,
  })));
});

// ── GET /api/stations/map/bbox ────────────────────────────────────────────────
router.get("/map/bbox", (req, res) => {
  const { latMin, latMax, lonMin, lonMax } = req.query;
  const rows = db.prepare("SELECT * FROM stations WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?").all(latMin, latMax, lonMin, lonMax);
  res.json(rows);
});

// ── GET /api/stations/rankings/depleted ───────────────────────────────────────
router.get("/rankings/depleted", (req, res) => {
  const limit = parseInt(req.query.limit || 10);
  const rows  = db.prepare("SELECT district_name, state_name, AVG(current_level) as avg FROM stations GROUP BY district_name, state_name ORDER BY avg DESC LIMIT ?").all(limit);
  res.json(rows.map(r => ({ district: r.district_name, state: r.state_name, avgLevel: round(r.avg) })));
});

// ── GET /api/stations/rankings/declining ──────────────────────────────────────
router.get("/rankings/declining", (req, res) => {
  const limit = parseInt(req.query.limit || 10);
  const rows  = db.prepare("SELECT district_name, state_name, AVG(level_diff) as avg FROM stations GROUP BY district_name, state_name ORDER BY avg ASC LIMIT ?").all(limit);
  res.json(rows.map(r => ({ district: r.district_name, state: r.state_name, avgDiff: round(r.avg) })));
});

// ── GET /api/stations/search?q=cauvery ───────────────────────────────────────
router.get("/search", (req, res) => {
  const q    = `%${req.query.q || ""}%`;
  const rows = db.prepare("SELECT * FROM stations WHERE district_name LIKE ? OR state_name LIKE ? OR basin LIKE ? LIMIT 100").all(q, q, q);
  res.json(rows);
});

// ── GET /api/stations/date?start=2020-01-01&end=2021-12-31 ───────────────────
router.get("/date", (req, res) => {
  const { start, end } = req.query;
  const rows = db.prepare("SELECT * FROM stations WHERE date BETWEEN ? AND ?").all(start, end);
  res.json(rows);
});

// ── GET /api/stations/state/:state (paginated) ───────────────────────────────
router.get("/state/:state", (req, res) => {
  const page   = parseInt(req.query.page || 0);
  const size   = parseInt(req.query.size || 50);
  const offset = page * size;
  const rows   = db.prepare("SELECT * FROM stations WHERE state_name = ? LIMIT ? OFFSET ?").all(req.params.state, size, offset);
  const total  = db.prepare("SELECT COUNT(*) as c FROM stations WHERE state_name = ?").get(req.params.state).c;
  res.json({ content: rows, totalElements: total, page, size });
});

// ── GET /api/stations/region/:region ─────────────────────────────────────────
router.get("/region/:region", (req, res) => {
  const page   = parseInt(req.query.page || 0);
  const size   = parseInt(req.query.size || 100);
  const offset = page * size;
  const rows   = db.prepare("SELECT * FROM stations WHERE region = ? LIMIT ? OFFSET ?").all(req.params.region, size, offset);
  const total  = db.prepare("SELECT COUNT(*) as c FROM stations WHERE region = ?").get(req.params.region).c;
  res.json({ content: rows, totalElements: total, page, size });
});

// ── GET /api/stations/district/:district ─────────────────────────────────────
router.get("/district/:district", (req, res) => {
  const rows = db.prepare("SELECT * FROM stations WHERE district_name = ?").all(req.params.district);
  res.json(rows);
});

// ── GET /api/stations/basin/:basin ───────────────────────────────────────────
router.get("/basin/:basin", (req, res) => {
  const rows = db.prepare("SELECT * FROM stations WHERE basin = ?").all(req.params.basin);
  res.json(rows);
});

// ── GET /api/stations/state/:state/district/:district ────────────────────────
router.get("/state/:state/district/:district", (req, res) => {
  const rows = db.prepare("SELECT * FROM stations WHERE state_name = ? AND district_name = ?").all(req.params.state, req.params.district);
  res.json(rows);
});

module.exports = router;