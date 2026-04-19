// backend/db/database.js
// Updated for tnfull.csv
// Columns: district_name, basin, date, station_name, latitude, longitude, currentlevel, level_diff
// + wsdi, wsdi_class added by train_model.py
// 61,564 rows | 32 districts | Tamil Nadu | 2013-2023

const Database = require("better-sqlite3");
const fs       = require("fs");
const path     = require("path");
const csv      = require("csv-parser");

const DB_PATH  = path.join(__dirname, "groundwater.db");
const CSV_PATH = path.join(__dirname, "..", "data", "wsdi_output.csv");

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");

// ── Create tables ─────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    email      TEXT    NOT NULL UNIQUE,
    password   TEXT    NOT NULL,
    role       TEXT    NOT NULL DEFAULT 'researcher',
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    active     INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS stations (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    date          TEXT,
    state_name    TEXT    DEFAULT 'Tamil Nadu',
    district_name TEXT,
    basin         TEXT,
    station_name  TEXT,
    region        TEXT    DEFAULT 'South',
    latitude      REAL,
    longitude     REAL,
    current_level REAL,
    level_diff    REAL,
    wsdi          REAL,
    wsdi_class    TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_district    ON stations(district_name);
  CREATE INDEX IF NOT EXISTS idx_station     ON stations(station_name);
  CREATE INDEX IF NOT EXISTS idx_wsdi_class  ON stations(wsdi_class);
  CREATE INDEX IF NOT EXISTS idx_basin       ON stations(basin);
  CREATE INDEX IF NOT EXISTS idx_date        ON stations(date);
  CREATE INDEX IF NOT EXISTS idx_dist_date   ON stations(district_name, date);

  CREATE TABLE IF NOT EXISTS weather_cache (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    district      TEXT    NOT NULL,
    temperature   REAL,
    precipitation REAL,
    humidity      REAL,
    fetched_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS prediction_logs (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    model_name       TEXT,
    district         TEXT,
    station          TEXT,
    predicted_level  REAL,
    input_lag1       REAL,
    input_lag2       REAL,
    input_lag3       REAL,
    input_level_diff REAL,
    input_year       INTEGER,
    input_month      INTEGER,
    requested_by     TEXT,
    predicted_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// ── Load CSV ──────────────────────────────────────────────────────────────────
function loadCSV() {
  const count = db.prepare("SELECT COUNT(*) as c FROM stations").get().c;
  if (count > 0) {
    console.log(`[DB] Already has ${count.toLocaleString()} records. Skipping load.`);
    return;
  }

  if (!fs.existsSync(CSV_PATH)) {
    console.log("[DB] wsdi_output.csv not found at:", CSV_PATH);
    console.log("[DB] Run:  cd ml && python train_model.py");
    console.log("[DB] Then: copy ml/outputs/wsdi_output.csv backend/data/");
    console.log("[DB] Loading sample data for now...");
    loadSampleData();
    return;
  }

  console.log("[DB] Loading wsdi_output.csv...");
  const start = Date.now();

  const insert = db.prepare(`
    INSERT INTO stations
      (date, state_name, district_name, basin, station_name, region,
       latitude, longitude, current_level, level_diff, wsdi, wsdi_class)
    VALUES
      (@date,@state_name,@district_name,@basin,@station_name,@region,
       @latitude,@longitude,@current_level,@level_diff,@wsdi,@wsdi_class)
  `);

  const insertMany = db.transaction((rows) => {
    for (const row of rows) insert.run(row);
  });

  const rows   = [];
  const stream = fs.createReadStream(CSV_PATH).pipe(csv());

  stream.on("data", (row) => {
    rows.push({
      date:          row.date          || "",
      state_name:    row.state_name    || "Tamil Nadu",
      district_name: row.district_name || row.district || "",
      basin:         row.basin         || "",
      station_name:  row.station_name  || row.station  || "",
      region:        "South",           // all Tamil Nadu = South
      latitude:      parseFloat(row.latitude  || 0) || null,
      longitude:     parseFloat(row.longitude || 0) || null,
      current_level: parseFloat(row.currentlevel || row.current_level || 0) || null,
      level_diff:    parseFloat(row.level_diff  || row.levelDiff      || 0) || null,
      wsdi:          parseFloat(row.wsdi   || 0) || null,
      wsdi_class:    row.wsdi_class || "Normal",
    });

    if (rows.length >= 1000) {
      insertMany(rows.splice(0, 1000));
    }
  });

  stream.on("end", () => {
    if (rows.length > 0) insertMany(rows);
    const total = db.prepare("SELECT COUNT(*) as c FROM stations").get().c;
    console.log(`[DB] Loaded ${total.toLocaleString()} records in ${Date.now() - start}ms`);
  });

  stream.on("error", (err) => {
    console.error("[DB] CSV error:", err.message);
    loadSampleData();
  });
}

// ── Sample data — all 32 Tamil Nadu districts from real dataset ───────────────
function loadSampleData() {
  const insert = db.prepare(`
    INSERT INTO stations
      (date,state_name,district_name,basin,station_name,region,
       latitude,longitude,current_level,level_diff,wsdi,wsdi_class)
    VALUES
      (@date,@state_name,@district_name,@basin,@station_name,@region,
       @latitude,@longitude,@current_level,@level_diff,@wsdi,@wsdi_class)
  `);

  // Real centroids from tnfull.csv analysis
  const districts = [
    ["Ariyalur",        "Cauvery",                                              11.1785, 79.2347,  4.67, -0.10, -0.62, "Mild"    ],
    ["Chennai",         "East Flowing Rivers Between Pennar And Kanyakumari",   13.0602, 80.2601,  5.60, -0.04, -0.61, "Mild"    ],
    ["Coimbatore",      "Cauvery",                                              10.9521, 76.9914, 16.25,  0.00,  0.31, "Normal"  ],
    ["Cuddalore",       "East Flowing Rivers Between Pennar And Kanyakumari",   11.5160, 79.5892, 20.24, -0.30, -1.20, "Moderate"],
    ["Dharmapuri",      "Cauvery",                                              12.1052, 78.1518,  9.84, -0.15, -0.70, "Mild"    ],
    ["Dindigul",        "Cauvery",                                              10.4260, 77.8850,  9.75, -0.20, -0.80, "Mild"    ],
    ["Erode",           "Cauvery",                                              11.4058, 77.5268,  9.22, -0.10, -0.50, "Mild"    ],
    ["Kancheepuram",    "East Flowing Rivers Between Pennar And Kanyakumari",   12.7194, 79.9860,  4.69, -0.05, -0.40, "Mild"    ],
    ["Kanniyakumari",   "West Flowing Rivers From Tadri To Kanyakumari",         8.2231, 77.3691,  6.59,  0.10,  0.22, "Normal"  ],
    ["Karur",           "Cauvery",                                              10.9541, 78.0845,  4.52, -0.03, -0.30, "Mild"    ],
    ["Krishnagiri",     "East Flowing Rivers Between Pennar And Kanyakumari",   12.5439, 78.1104, 12.00, -0.25, -1.00, "Mild"    ],
    ["Madurai",         "East Flowing Rivers Between Pennar And Kanyakumari",    9.9567, 78.0728,  9.19, -0.25, -1.45, "Moderate"],
    ["Nagapattinam",    "Cauvery",                                              10.8592, 79.7482,  5.34, -0.08, -0.45, "Mild"    ],
    ["Namakkal",        "Cauvery",                                              11.3477, 78.1135,  9.57, -0.12, -0.55, "Mild"    ],
    ["Perambalur",      "East Flowing Rivers Between Pennar And Kanyakumari",   11.2412, 78.8683,  7.39, -0.10, -0.48, "Mild"    ],
    ["Pudukkottai",     "East Flowing Rivers Between Pennar And Kanyakumari",   10.3573, 78.8749,  5.90, -0.08, -0.42, "Mild"    ],
    ["Ramanathapuram",  "East Flowing Rivers Between Pennar And Kanyakumari",    9.3701, 78.7824,  4.21, -0.05, -0.35, "Mild"    ],
    ["Salem",           "East Flowing Rivers Between Pennar And Kanyakumari",   11.6461, 78.1855, 10.72, -0.03, -0.82, "Mild"    ],
    ["Sivaganga",       "East Flowing Rivers Between Pennar And Kanyakumari",   10.1694, 78.4349,  8.45, -0.12, -0.60, "Mild"    ],
    ["Thanjavur",       "Cauvery",                                              10.8021, 79.2362,  4.81, -0.06, -0.38, "Mild"    ],
    ["The Nilgiris",    "Cauvery",                                              11.4370, 76.6333,  4.22,  0.05,  0.15, "Normal"  ],
    ["Theni",           "East Flowing Rivers Between Pennar And Kanyakumari",    9.9424, 77.4557, 12.20, -0.18, -0.88, "Mild"    ],
    ["Thiruvallur",     "East Flowing Rivers Between Pennar And Kanyakumari",   13.1733, 79.9496,  4.20, -0.04, -0.32, "Mild"    ],
    ["Thiruvarur",      "Cauvery",                                              10.7263, 79.5409,  3.75, -0.03, -0.28, "Mild"    ],
    ["Thoothukkudi",    "East Flowing Rivers Between Pennar And Kanyakumari",    9.1143, 78.1418,  9.98, -0.15, -0.72, "Mild"    ],
    ["Tiruchirappalli", "Cauvery",                                              10.8863, 78.5927,  7.49, -0.10, -0.50, "Mild"    ],
    ["Tirunelveli",     "East Flowing Rivers Between Pennar And Kanyakumari",    8.7558, 77.5541,  6.78, -0.09, -0.46, "Mild"    ],
    ["Tiruppur",        "Cauvery",                                              10.7580, 77.5181,  4.71, -0.06, -0.38, "Mild"    ],
    ["Tiruvannamalai",  "East Flowing Rivers Between Pennar And Kanyakumari",   12.4254, 79.1622,  6.23, -0.08, -0.44, "Mild"    ],
    ["Vellore",         "East Flowing Rivers Between Pennar And Kanyakumari",   12.8241, 79.0238,  8.61, -0.12, -0.58, "Mild"    ],
    ["Viluppuram",      "East Flowing Rivers Between Pennar And Kanyakumari",   11.9310, 79.2661,  5.25, -0.07, -0.40, "Mild"    ],
    ["Virudhunagar",    "East Flowing Rivers Between Pennar And Kanyakumari",    9.4967, 77.8647,  7.98, -0.11, -0.52, "Mild"    ],
  ];

  const insertMany = db.transaction((rows) => {
    for (const r of rows) insert.run(r);
  });

  const rows = districts.map(([d, b, lat, lon, level, diff, wsdi, cls]) => ({
    date: "2023-01-01", state_name: "Tamil Nadu",
    district_name: d, basin: b, station_name: d + " Central",
    region: "South", latitude: lat, longitude: lon,
    current_level: level, level_diff: diff,
    wsdi, wsdi_class: cls,
  }));

  insertMany(rows);
  console.log(`[DB] Loaded ${rows.length} sample district records (all 32 TN districts).`);
}

loadCSV();
module.exports = db;