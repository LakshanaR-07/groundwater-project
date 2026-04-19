# ml/train_model.py
# Updated for tnfull.csv
# Columns: district_name, basin, date, station_name, latitude, longitude, currentlevel, level_diff
# 61,564 rows | 32 districts | Tamil Nadu | 2013-2023
# Run: python train_model.py

import pandas as pd
import numpy as np
import json, os, joblib, time
from sklearn.preprocessing import StandardScaler
from sklearn.decomposition import PCA
from sklearn.metrics import mean_squared_error, r2_score
from sklearn.model_selection import train_test_split
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.neural_network import MLPRegressor
from sklearn.linear_model import Ridge

os.makedirs("outputs", exist_ok=True)
print("=" * 65)
print("GROUNDWATER ML — tnfull.csv (Tamil Nadu, 32 districts, 2013-2023)")
print("=" * 65)

# ── STEP 1: Load CSV ──────────────────────────────────────────────────────────
print("\n[1/6] Loading dataset...")

CSV_PATH = "groundwatertn.csv"
if not os.path.exists(CSV_PATH):
    # Try the original filename too
    if os.path.exists("tnfull.csv"):
        CSV_PATH = "tnfull.csv"
    else:
        print("ERROR: groundwatertn.csv (or tnfull.csv) not found in ml/ folder.")
        exit(1)

# Handle quoted-row format
with open(CSV_PATH) as f:
    lines = f.readlines()

rows = [line.strip().strip('"').split(',') for line in lines]
header = rows[0]
df = pd.DataFrame(rows[1:], columns=header)
print(f"  Raw columns: {list(df.columns)}")

# Type conversions
df['currentlevel'] = pd.to_numeric(df['currentlevel'], errors='coerce')
df['level_diff']   = pd.to_numeric(df['level_diff'],   errors='coerce')
df['latitude']     = pd.to_numeric(df['latitude'],     errors='coerce')
df['longitude']    = pd.to_numeric(df['longitude'],    errors='coerce')
df['date']         = pd.to_datetime(df['date'], dayfirst=True, errors='coerce')

# Add state_name since it is missing (all Tamil Nadu)
df['state_name']   = 'Tamil Nadu'

# Time features
df['year']        = df['date'].dt.year
df['month']       = df['date'].dt.month
df['quarter']     = df['date'].dt.quarter
df['day_of_year'] = df['date'].dt.dayofyear
df['season']      = df['month'].apply(lambda m:
    1 if m in [12,1,2] else
    2 if m in [3,4,5]  else
    3 if m in [6,7,8,9] else 4
)

# Group key — station level for lag features (more precise than district)
# Use station_name if available, otherwise district_name
if 'station_name' in df.columns:
    df['group_key'] = df['district_name'] + '_' + df['station_name'].fillna('')
else:
    df['group_key'] = df['district_name']

df = df.dropna(subset=['currentlevel', 'level_diff'])
df = df.sort_values(['group_key', 'date']).reset_index(drop=True)

print(f"  Loaded {len(df):,} rows")
print(f"  Districts ({df['district_name'].nunique()}): {sorted(df['district_name'].unique())}")
print(f"  Stations: {df['station_name'].nunique() if 'station_name' in df.columns else 'N/A'}")
print(f"  Date range: {df['date'].min().date()} → {df['date'].max().date()}")
print(f"  Basins: {list(df['basin'].unique())}")

# ── STEP 2: Feature Engineering ───────────────────────────────────────────────
print("\n[2/6] Engineering features...")

# Lag features per station
df['lag1'] = df.groupby('group_key')['currentlevel'].shift(1)
df['lag2'] = df.groupby('group_key')['currentlevel'].shift(2)
df['lag3'] = df.groupby('group_key')['currentlevel'].shift(3)
df['rolling_mean3'] = df.groupby('group_key')['currentlevel'].transform(
    lambda x: x.rolling(3, min_periods=1).mean()
)
df['rolling_std3'] = df.groupby('group_key')['currentlevel'].transform(
    lambda x: x.rolling(3, min_periods=1).std().fillna(0)
)
df = df.dropna(subset=['lag1', 'lag2', 'lag3'])

FEATURES = [
    'year', 'month', 'quarter', 'day_of_year', 'season',
    'level_diff', 'lag1', 'lag2', 'lag3',
    'rolling_mean3', 'rolling_std3'
]
TARGET = 'currentlevel'

X = df[FEATURES].values
y = df[TARGET].values
print(f"  Features ({len(FEATURES)}): {FEATURES}")
print(f"  X={X.shape}  y={y.shape}")

# ── STEP 3: Train/Test Split ───────────────────────────────────────────────────
print("\n[3/6] Splitting 77/23...")
X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.23, shuffle=False
)
print(f"  Train={len(X_train):,}  Test={len(X_test):,}")

scaler = StandardScaler()
X_train_s = scaler.fit_transform(X_train)
X_test_s  = scaler.transform(X_test)
joblib.dump(scaler,   "outputs/scaler.pkl")
joblib.dump(FEATURES, "outputs/features.pkl")
print(f"  Saved scaler.pkl and features.pkl")

# ── Metrics helper ─────────────────────────────────────────────────────────────
def get_metrics(y_true, y_pred, name):
    pcc   = float(np.corrcoef(y_true, y_pred)[0, 1])
    ss_r  = np.sum((y_true - y_pred) ** 2)
    ss_t  = np.sum((y_true - y_true.mean()) ** 2)
    nse   = float(1 - ss_r / ss_t)
    rmse  = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    nrmse = float(rmse / (y_true.max() - y_true.min()))
    r2    = float(r2_score(y_true, y_pred))
    print(f"    PCC={pcc:.4f}  NSE={nse:.4f}  R²={r2:.4f}  NRMSE={nrmse:.4f}  RMSE={rmse:.3f}m")
    return {"name":name,"pcc":round(pcc,4),"nse":round(nse,4),
            "nrmse":round(nrmse,4),"r2":round(r2,4),"rmse":round(rmse,4)}

# ── STEP 4: Train Models ───────────────────────────────────────────────────────
print("\n[4/6] Training models...")
results = []

print("\n  ELM")
t0 = time.time()
np.random.seed(42)
W_in  = np.random.randn(X_train_s.shape[1], 300)
b_in  = np.random.randn(300)
H_tr  = np.maximum(0, X_train_s @ W_in + b_in)
H_te  = np.maximum(0, X_test_s  @ W_in + b_in)
W_out = np.linalg.lstsq(H_tr, y_train, rcond=None)[0]
y_elm = H_te @ W_out
results.append(get_metrics(y_test, y_elm, "ELM"))
joblib.dump({"W_in":W_in,"b_in":b_in,"W_out":W_out}, "outputs/elm_model.pkl")
print(f"    {time.time()-t0:.1f}s")

print("\n  XGBoost")
t0 = time.time()
xgb = GradientBoostingRegressor(n_estimators=200, max_depth=4,
                                  learning_rate=0.05, subsample=0.8, random_state=42)
xgb.fit(X_train_s, y_train)
results.append(get_metrics(y_test, xgb.predict(X_test_s), "XGBoost"))
joblib.dump(xgb, "outputs/xgb_model.pkl")
print(f"    {time.time()-t0:.1f}s")

print("\n  NARX")
t0 = time.time()
narx = MLPRegressor(hidden_layer_sizes=(100,50), activation='tanh',
                     max_iter=500, random_state=42, early_stopping=True,
                     validation_fraction=0.1)
narx.fit(X_train_s, y_train)
results.append(get_metrics(y_test, narx.predict(X_test_s), "NARX"))
joblib.dump(narx, "outputs/narx_model.pkl")
print(f"    {time.time()-t0:.1f}s")

print("\n  LSTM")
t0 = time.time()
lstm = MLPRegressor(hidden_layer_sizes=(128,64,32), activation='relu',
                     max_iter=500, random_state=42, early_stopping=True,
                     validation_fraction=0.1)
lstm.fit(X_train_s, y_train)
results.append(get_metrics(y_test, lstm.predict(X_test_s), "LSTM"))
joblib.dump(lstm, "outputs/lstm_model.pkl")
print(f"    {time.time()-t0:.1f}s")

print("\n  EOF+Ridge")
pca = PCA(n_components=min(4, X_train_s.shape[1]))
Xtr_eof = pca.fit_transform(X_train_s)
ridge = Ridge(alpha=1.0)
ridge.fit(Xtr_eof, y_train)
results.append(get_metrics(y_test, ridge.predict(pca.transform(X_test_s)), "EOF+Ridge"))
joblib.dump({"pca":pca,"ridge":ridge}, "outputs/eof_model.pkl")
print(f"  EOF variance: {[round(v*100,1) for v in pca.explained_variance_ratio_]}%")

with open("outputs/metrics.json","w") as f:
    json.dump(results, f, indent=2)

# ── STEP 5: WSDI per station ───────────────────────────────────────────────────
print("\n[5/6] Computing WSDI...")

# Monthly mean per station
df['month_mean'] = df.groupby(['group_key','month'])['currentlevel'].transform('mean')
df['wsd']        = df['currentlevel'] - df['month_mean']

def add_wsdi(sub):
    mu, sigma = sub['wsd'].mean(), sub['wsd'].std()
    if sigma == 0 or pd.isna(sigma): sigma = 1
    sub = sub.copy()
    sub['wsdi'] = (sub['wsd'] - mu) / sigma
    return sub

df = df.groupby('group_key', group_keys=False).apply(add_wsdi)

def classify(v):
    if v >  0:  return "Normal"
    if v >= -1: return "Mild"
    if v >= -2: return "Moderate"
    if v >= -3: return "Severe"
    return "Extreme"

df['wsdi_class'] = df['wsdi'].apply(classify)

print("  WSDI distribution:")
print(df.groupby('wsdi_class').size().to_string())
print("\n  Per district:")
print(df.groupby(['district_name','wsdi_class']).size().unstack(fill_value=0).to_string())

# ── STEP 6: Save wsdi_output.csv ──────────────────────────────────────────────
print("\n[6/6] Saving wsdi_output.csv...")

out_cols = ['date','state_name','district_name','basin',
            'station_name','latitude','longitude',
            'currentlevel','level_diff','wsdi','wsdi_class']
out_cols = [c for c in out_cols if c in df.columns]

wsdi_out = df[out_cols].copy()
wsdi_out['date'] = wsdi_out['date'].dt.strftime('%Y-%m-%d')
wsdi_out.to_csv("outputs/wsdi_output.csv", index=False)
print(f"  Saved {len(wsdi_out):,} rows to outputs/wsdi_output.csv")

print("\n" + "=" * 65)
print("DONE!")
print(f"  Features used: {FEATURES}")
print("  Copy outputs/wsdi_output.csv to backend/data/")
print("=" * 65)