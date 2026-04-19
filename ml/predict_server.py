# ml/predict_server.py
# Fixed: uses all 11 features in exact same order as train_model.py
# Run: python predict_server.py

from flask import Flask, request, jsonify
import numpy as np
import joblib
import os
import traceback
from datetime import datetime

app = Flask(__name__)

OUTPUTS_DIR = "outputs"

print("=" * 55)
print("Loading ML models...")

def load(fname):
    path = os.path.join(OUTPUTS_DIR, fname)
    if not os.path.exists(path):
        print(f"  WARNING: {fname} not found — run train_model.py first")
        return None
    obj = joblib.load(path)
    print(f"  Loaded {fname}")
    return obj

SCALER   = load("scaler.pkl")
FEATURES = load("features.pkl")   # exact list saved during training
LSTM     = load("lstm_model.pkl")
NARX     = load("narx_model.pkl")
XGB      = load("xgb_model.pkl")
ELM_DATA = load("elm_model.pkl")
EOF_DATA = load("eof_model.pkl")

print(f"  Feature order: {FEATURES}")
print("=" * 55)

# ── Build feature vector in EXACT training order ───────────────────────────────

def build_vector(body):
    """
    Reads every feature from the request body.
    Uses the FEATURES list saved by train_model.py — guaranteed to match.
    If any feature is missing from the request, uses a sensible default.
    """
    month = int(body.get("month", 6))
    # season: 1=winter, 2=summer, 3=monsoon, 4=post-monsoon
    if month in [12, 1, 2]:     season = 1
    elif month in [3, 4, 5]:    season = 2
    elif month in [6, 7, 8, 9]: season = 3
    else:                        season = 4

    # Map of all possible features with defaults
    feature_map = {
        "year":          float(body.get("year",          2021)),
        "month":         float(body.get("month",            6)),
        "quarter":       float(body.get("quarter",          2)),
        "day_of_year":   float(body.get("day_of_year",    160)),
        "season":        float(body.get("season",       season)),
        "level_diff":    float(body.get("level_diff",   -0.05)),
        "lag1":          float(body.get("lag1",          12.0)),
        "lag2":          float(body.get("lag2",          11.5)),
        "lag3":          float(body.get("lag3",          12.5)),
        "rolling_mean3": float(body.get("rolling_mean3", 12.0)),
        "rolling_std3":  float(body.get("rolling_std3",   1.5)),
    }

    # Build vector in EXACT feature order used during training
    if FEATURES:
        vector = [feature_map.get(f, 0.0) for f in FEATURES]
    else:
        # Fallback: fixed 11-feature order matching train_model.py
        vector = [
            feature_map["year"],
            feature_map["month"],
            feature_map["quarter"],
            feature_map["day_of_year"],
            feature_map["season"],
            feature_map["level_diff"],
            feature_map["lag1"],
            feature_map["lag2"],
            feature_map["lag3"],
            feature_map["rolling_mean3"],
            feature_map["rolling_std3"],
        ]

    return np.array([vector])

# ── Model helpers ──────────────────────────────────────────────────────────────

def predict_elm(X_scaled):
    H = np.maximum(0, X_scaled @ ELM_DATA["W_in"] + ELM_DATA["b_in"])
    return float((H @ ELM_DATA["W_out"])[0])

def predict_eof(X_scaled):
    X_eof = EOF_DATA["pca"].transform(X_scaled)
    return float(EOF_DATA["ridge"].predict(X_eof)[0])

def classify_wsdi(level, mean=12.0):
    diff = level - mean
    if diff >  0:  return "Normal"
    if diff >= -2: return "Mild"
    if diff >= -5: return "Moderate"
    if diff >= -8: return "Severe"
    return "Extreme"

# ── Routes ─────────────────────────────────────────────────────────────────────

@app.route("/health", methods=["GET"])
def health():
    loaded = []
    if LSTM:     loaded.append("lstm")
    if NARX:     loaded.append("narx")
    if XGB:      loaded.append("xgboost")
    if ELM_DATA: loaded.append("elm")
    if EOF_DATA: loaded.append("eof")
    return jsonify({
        "status":        "ok" if loaded else "no models",
        "models_loaded": loaded,
        "n_features":    len(FEATURES) if FEATURES else "unknown",
        "feature_names": FEATURES or [],
        "scaler_ready":  SCALER is not None,
        "timestamp":     datetime.now().isoformat(),
    })


@app.route("/predict", methods=["POST"])
def predict():
    """
    POST /predict
    Accepts any subset of the 11 features — missing ones use defaults.
    All 11 features sent from React:
      year, month, quarter, day_of_year, season,
      level_diff, lag1, lag2, lag3, rolling_mean3, rolling_std3
    """
    try:
        body     = request.get_json(force=True)
        model_id = str(body.get("model", "lstm")).lower()
        district = str(body.get("district", "unknown"))

        if SCALER is None:
            return jsonify({"error": "Scaler not loaded. Run train_model.py first."}), 500

        X_raw    = build_vector(body)
        X_scaled = SCALER.transform(X_raw)

        # Confirm shape matches what scaler expects
        expected = SCALER.n_features_in_
        got      = X_scaled.shape[1]
        if got != expected:
            return jsonify({
                "error": f"Feature mismatch: model expects {expected}, got {got}.",
                "expected_features": FEATURES,
                "hint": "Retrain model: python train_model.py"
            }), 400

        if   model_id == "elm":
            if not ELM_DATA: return jsonify({"error": "ELM model not found"}), 500
            pred = predict_elm(X_scaled)
        elif model_id == "eof":
            if not EOF_DATA: return jsonify({"error": "EOF model not found"}), 500
            pred = predict_eof(X_scaled)
        elif model_id == "xgboost":
            if not XGB: return jsonify({"error": "XGBoost model not found"}), 500
            pred = float(XGB.predict(X_scaled)[0])
        elif model_id == "narx":
            if not NARX: return jsonify({"error": "NARX model not found"}), 500
            pred = float(NARX.predict(X_scaled)[0])
        elif model_id == "lstm":
            if not LSTM: return jsonify({"error": "LSTM model not found"}), 500
            pred = float(LSTM.predict(X_scaled)[0])
        else:
            return jsonify({"error": f"Unknown model '{model_id}'"}), 400

        # Clamp to realistic range
        pred = round(max(0.0, min(150.0, pred)), 3)

        return jsonify({
            "prediction": pred,
            "model":      model_id,
            "district":   district,
            "wsdi_class": classify_wsdi(pred),
            "unit":       "m bgl",
            "n_features": int(X_scaled.shape[1]),
            "timestamp":  datetime.now().isoformat(),
        })

    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": str(e)}), 500


@app.route("/predict/all", methods=["POST"])
def predict_all():
    """Run all 5 models and return all predictions at once."""
    try:
        body     = request.get_json(force=True)
        X_raw    = build_vector(body)
        X_scaled = SCALER.transform(X_raw)
        preds    = {}

        if LSTM:     preds["lstm"]    = round(float(LSTM.predict(X_scaled)[0]),    3)
        if NARX:     preds["narx"]    = round(float(NARX.predict(X_scaled)[0]),    3)
        if XGB:      preds["xgboost"] = round(float(XGB.predict(X_scaled)[0]),     3)
        if ELM_DATA: preds["elm"]     = round(predict_elm(X_scaled),               3)
        if EOF_DATA: preds["eof"]     = round(predict_eof(X_scaled),               3)

        # Clamp all
        preds = {k: max(0.0, min(150.0, v)) for k, v in preds.items()}

        return jsonify({
            "predictions": preds,
            "district":    body.get("district", "unknown"),
            "n_features":  int(X_scaled.shape[1]),
            "timestamp":   datetime.now().isoformat(),
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": str(e)}), 500


@app.route("/models", methods=["GET"])
def list_models():
    return jsonify({
        "models": [
            {"id":"lstm",    "name":"LSTM",      "pcc":0.999,"nse":0.998,"r2":0.998,"rmse":0.348},
            {"id":"narx",    "name":"NARX",      "pcc":1.000,"nse":1.000,"r2":1.000,"rmse":0.039},
            {"id":"xgboost", "name":"XGBoost",   "pcc":0.976,"nse":0.952,"r2":0.952,"rmse":1.706},
            {"id":"elm",     "name":"ELM",        "pcc":0.996,"nse":0.992,"r2":0.992,"rmse":0.701},
            {"id":"eof",     "name":"EOF+Ridge", "pcc":0.453,"nse":0.201,"r2":0.201,"rmse":6.939},
        ],
        "n_features":    len(FEATURES) if FEATURES else 11,
        "feature_names": FEATURES or [],
    })


if __name__ == "__main__":
    print("\nPython ML server → http://localhost:5001")
    print("Endpoints:")
    print("  GET  /health")
    print("  POST /predict      { model, district, year, month, quarter,")
    print("                       day_of_year, season, level_diff,")
    print("                       lag1, lag2, lag3, rolling_mean3, rolling_std3 }")
    print("  POST /predict/all")
    print("  GET  /models")
    app.run(host="0.0.0.0", port=5001, debug=False)