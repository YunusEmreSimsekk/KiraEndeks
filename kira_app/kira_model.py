"""Kira tahmin modeli: veri hazırlama, eğitim, tahmin ve istatistikler.

Önceki sürümde `metre_kare_basina = price / size` özelliği her satırın kendi
fiyatından hesaplandığı için hedef sızıntısı (data leakage) vardı. Bu modülde
m² kira değerleri yalnızca *eğitim verisinden* mahalle/ilçe medyanı olarak
hesaplanır (eğitim satırları için out-of-fold), böylece raporlanan metrikler
gerçek kullanımı yansıtır.
"""
from __future__ import annotations

import os

os.environ.setdefault("LOKY_MAX_CPU_COUNT", str(os.cpu_count() or 1))

from datetime import datetime
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.inspection import permutation_importance
from sklearn.metrics import (mean_absolute_error, mean_squared_error,
                             median_absolute_error, r2_score)
from sklearn.model_selection import KFold, train_test_split

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "hepsiemlak" / "hepsi_emlak.csv"
ARTIFACT_PATH = Path(__file__).resolve().parent / "artifacts" / "kira_model.joblib"

# Aykırı değer sınırları (28M TL kira, 6000 m² gibi kayıtlar modeli bozuyordu)
LIMITS = {
    "price": (5_000, 400_000),
    "size": (20, 1_000),
    "room_count": (0, 10),
    "salon_count": (0, 4),
    "age": (0, 100),
    "floor": (-2, 50),
}

FEATURES = [
    "type_code", "room_count", "salon_count", "toplam_oda", "size", "age",
    "floor", "district_m2", "neigh_m2", "neigh_count", "naive_price",
]
FEATURE_LABELS = {
    "type_code": "Konut tipi",
    "room_count": "Oda sayısı",
    "salon_count": "Salon sayısı",
    "toplam_oda": "Toplam oda",
    "size": "Metrekare",
    "age": "Bina yaşı",
    "floor": "Kat",
    "district_m2": "İlçe m² kira seviyesi",
    "neigh_m2": "Mahalle m² kira seviyesi",
    "neigh_count": "Mahalledeki ilan sayısı",
    "naive_price": "m² × mahalle m² kirası",
}


def _f(x, nd: int = 2):
    """numpy/NaN değerlerini JSON uyumlu float'a çevirir."""
    if x is None:
        return None
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    if np.isnan(x) or np.isinf(x):
        return None
    return round(x, nd)


# --------------------------------------------------------------------------- #
# Veri
# --------------------------------------------------------------------------- #
def load_data(path: Path = DATA_PATH) -> pd.DataFrame:
    df = pd.read_csv(path).dropna(subset=["price"])
    for col, (lo, hi) in LIMITS.items():
        if col == "floor":
            continue
        df = df[df[col].between(lo, hi)]
    df = df[df["floor"].isna() | df["floor"].between(*LIMITS["floor"])]
    df = df.copy()
    df["m2_price"] = df["price"] / df["size"]
    return df.reset_index(drop=True)


class LocationEncoder:
    """Mahalle ve ilçe için yumuşatılmış (smoothed) medyan m² kira değeri."""

    def __init__(self, k: float = 5.0):
        self.k = k

    def fit(self, df: pd.DataFrame) -> "LocationEncoder":
        self.global_ = float(df["m2_price"].median())
        d = df.groupby("district")["m2_price"].agg(["median", "count"])
        self.district_ = ((d["median"] * d["count"] + self.global_ * self.k)
                          / (d["count"] + self.k)).to_dict()
        n = df.groupby(["district", "neighborhood"])["m2_price"].agg(["median", "count"])
        prior = np.array([self.district_[key[0]] for key in n.index])
        vals = (n["median"].to_numpy() * n["count"].to_numpy() + prior * self.k) / (n["count"].to_numpy() + self.k)
        self.neigh_ = dict(zip(n.index, vals))
        self.neigh_count_ = n["count"].to_dict()
        return self

    def transform(self, df: pd.DataFrame):
        d = df["district"].map(self.district_).astype(float).fillna(self.global_)
        keys = list(zip(df["district"], df["neighborhood"]))
        n = pd.Series([self.neigh_.get(k, np.nan) for k in keys], index=df.index).fillna(d)
        c = pd.Series([self.neigh_count_.get(k, 0) for k in keys], index=df.index)
        return d, n, c


def build_features(df: pd.DataFrame, enc: LocationEncoder, type_map: dict, floor_median: float) -> pd.DataFrame:
    X = pd.DataFrame(index=df.index)
    X["type_code"] = df["type"].map(type_map).astype(float).fillna(-1)
    X["room_count"] = df["room_count"].astype(float)
    X["salon_count"] = df["salon_count"].astype(float)
    X["toplam_oda"] = X["room_count"] + X["salon_count"]
    X["size"] = df["size"].astype(float)
    X["age"] = df["age"].astype(float)
    X["floor"] = pd.to_numeric(df["floor"], errors="coerce").fillna(floor_median)
    d, n, c = enc.transform(df)
    X["district_m2"] = d
    X["neigh_m2"] = n
    X["neigh_count"] = c
    X["naive_price"] = n * X["size"]
    return X[FEATURES]


def oof_features(df: pd.DataFrame, type_map: dict, floor_median: float, folds: int = 5) -> pd.DataFrame:
    """Eğitim satırlarının konum özelliklerini, o satırı görmeyen katlardan üretir."""
    parts = []
    for tr_idx, va_idx in KFold(folds, shuffle=True, random_state=42).split(df):
        enc = LocationEncoder().fit(df.iloc[tr_idx])
        parts.append(build_features(df.iloc[va_idx], enc, type_map, floor_median))
    return pd.concat(parts).loc[df.index]


def _metrics(y_true, y_pred) -> dict:
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    pct = np.abs(y_pred - y_true) / y_true
    return {
        "mae": _f(mean_absolute_error(y_true, y_pred), 0),
        "medae": _f(median_absolute_error(y_true, y_pred), 0),
        "rmse": _f(np.sqrt(mean_squared_error(y_true, y_pred)), 0),
        "r2": _f(r2_score(y_true, y_pred), 4),
        "mape": _f(pct.mean() * 100, 1),
        "within10": _f((pct <= 0.10).mean() * 100, 1),
        "within20": _f((pct <= 0.20).mean() * 100, 1),
    }


# --------------------------------------------------------------------------- #
# Eğitim
# --------------------------------------------------------------------------- #
def train_and_save(path: Path = ARTIFACT_PATH, verbose: bool = True) -> dict:
    df = load_data()
    type_map = {t: i for i, t in enumerate(df["type"].value_counts().index)}
    train_df, test_df = train_test_split(df, test_size=0.2, random_state=42)
    floor_median = float(train_df["floor"].median())

    X_tr = oof_features(train_df, type_map, floor_median)
    y_tr = np.log(train_df["price"].to_numpy())
    enc = LocationEncoder().fit(train_df)
    X_te = build_features(test_df, enc, type_map, floor_median)
    y_te = test_df["price"].to_numpy()

    candidates = {
        "Random Forest": RandomForestRegressor(
            n_estimators=200, min_samples_leaf=3, max_features=0.6, n_jobs=-1, random_state=42),
        "Gradient Boosting": HistGradientBoostingRegressor(
            max_iter=600, learning_rate=0.04, max_leaf_nodes=31, min_samples_leaf=15,
            l2_regularization=1.0, random_state=42),
    }
    results, preds = {}, {}
    results["Mahalle ortalaması (referans)"] = _metrics(y_te, X_te["naive_price"])
    for name, model in candidates.items():
        model.fit(X_tr, y_tr)
        preds[name] = np.exp(model.predict(X_te))
        results[name] = _metrics(y_te, preds[name])
        if verbose:
            print(f"{name:20s} -> {results[name]}")

    best = min(candidates, key=lambda n: results[n]["mae"])
    best_model = candidates[best]
    p_best = preds[best]

    log_res = np.log(y_te) - np.log(p_best)
    q_lo, q_hi = np.quantile(log_res, [0.15, 0.85])

    perm = permutation_importance(best_model, X_te, np.log(y_te), n_repeats=5, random_state=42, n_jobs=-1)
    importance = sorted(
        [{"feature": f, "label": FEATURE_LABELS[f], "value": _f(v, 4)}
         for f, v in zip(FEATURES, perm.importances_mean)],
        key=lambda r: -r["value"])

    pct_err = (p_best - y_te) / y_te * 100
    counts, edges = np.histogram(np.clip(pct_err, -100, 100), bins=20, range=(-100, 100))
    rng = np.random.default_rng(0)
    idx = rng.choice(len(y_te), size=min(800, len(y_te)), replace=False)

    evaluation = {
        "best": best,
        "metrics": results,
        "importance": importance,
        "scatter": [[_f(y_te[i], 0), _f(p_best[i], 0)] for i in idx],
        "error_hist": {"edges": [_f(e, 0) for e in edges], "counts": counts.tolist()},
        "interval": {"lo_pct": _f((np.exp(q_lo) - 1) * 100, 1), "hi_pct": _f((np.exp(q_hi) - 1) * 100, 1)},
        "n_train": int(len(train_df)),
        "n_test": int(len(test_df)),
        "n_total": int(len(df)),
        "trained_at": datetime.now().strftime("%d.%m.%Y %H:%M"),
    }

    # Son model: tüm temiz veriyle yeniden eğit
    floor_full = float(df["floor"].median())
    final_model = clone(best_model).fit(oof_features(df, type_map, floor_full), np.log(df["price"].to_numpy()))
    if hasattr(final_model, "n_jobs"):
        final_model.n_jobs = 1
    bundle = {
        "model": final_model,
        "encoder": LocationEncoder().fit(df),
        "type_map": type_map,
        "floor_median": floor_full,
        "interval": (float(q_lo), float(q_hi)),
        "evaluation": evaluation,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(bundle, path, compress=3)
    if verbose:
        print(f"\nEn iyi model: {best}  ->  {path}")
    return bundle


# --------------------------------------------------------------------------- #
# Tahmin ve istatistik servisi
# --------------------------------------------------------------------------- #
FLOOR_LABELS = {-2: "Kot 2", -1: "Kot 1", 0: "Zemin"}


def _room_label(room, salon) -> str:
    room, salon = int(room), int(salon)
    return "Stüdyo" if salon == 0 and room <= 1 else f"{room}+{salon}"


class KiraPredictor:
    def __init__(self, artifact_path: Path = ARTIFACT_PATH):
        if not artifact_path.exists():
            print("Model bulunamadı, eğitiliyor...")
            train_and_save(artifact_path)
        self.bundle = joblib.load(artifact_path)
        if hasattr(self.bundle["model"], "n_jobs"):
            self.bundle["model"].n_jobs = 1
        self.df = load_data()
        self.df["room_label"] = [_room_label(r, s) for r, s in zip(self.df["room_count"], self.df["salon_count"])]
        self.neigh_by_district = {
            d: sorted(g["neighborhood"].unique().tolist()) for d, g in self.df.groupby("district")}

    # ---- meta ------------------------------------------------------------ #
    def meta(self) -> dict:
        df = self.df
        dstats = df.groupby("district").agg(
            count=("price", "size"), median_rent=("price", "median"), median_m2=("m2_price", "median"))
        types = df["type"].value_counts()
        return {
            "districts": [
                {"name": d, "count": int(r["count"]), "median_rent": _f(r["median_rent"], 0),
                 "median_m2": _f(r["median_m2"], 1)}
                for d, r in dstats.iterrows()],
            "neighborhoods": self.neigh_by_district,
            "types": [{"name": t, "label": t.replace("Kiralık ", ""), "count": int(c)} for t, c in types.items()],
            "stats": {
                "listings": int(len(df)),
                "districts": int(df["district"].nunique()),
                "neighborhoods": int(df["neighborhood"].nunique()),
                "median_rent": _f(df["price"].median(), 0),
            },
            "limits": {k: list(v) for k, v in LIMITS.items() if k != "price"},
        }

    def is_valid_location(self, district: str, neighborhood: str) -> bool:
        return neighborhood in self.neigh_by_district.get(district, [])

    # ---- tahmin ---------------------------------------------------------- #
    def predict(self, data: dict) -> dict:
        b = self.bundle
        row = pd.DataFrame([data])
        X = build_features(row, b["encoder"], b["type_map"], b["floor_median"])
        pred = float(np.exp(b["model"].predict(X)[0]))
        q_lo, q_hi = b["interval"]

        df = self.df
        dist_df = df[df["district"] == data["district"]]
        neigh_df = dist_df[dist_df["neighborhood"] == data["neighborhood"]]

        clip_hi = dist_df["price"].quantile(0.98)
        counts, edges = np.histogram(dist_df["price"].clip(upper=clip_hi), bins=12)
        marker = int(np.clip(np.searchsorted(edges, pred, side="right") - 1, 0, len(counts) - 1))

        common_room = neigh_df["room_label"].mode()
        location = {
            "district": data["district"],
            "neighborhood": data["neighborhood"],
            "neigh_count": int(len(neigh_df)),
            "district_count": int(len(dist_df)),
            "neigh_median_rent": _f(neigh_df["price"].median(), 0),
            "neigh_median_m2": _f(neigh_df["m2_price"].median(), 1),
            "neigh_avg_size": _f(neigh_df["size"].mean(), 0),
            "neigh_avg_age": _f(neigh_df["age"].mean(), 0),
            "neigh_common_room": common_room.iloc[0] if len(common_room) else None,
            "district_median_rent": _f(dist_df["price"].median(), 0),
            "district_median_m2": _f(dist_df["m2_price"].median(), 1),
            "city_median_rent": _f(df["price"].median(), 0),
            "city_median_m2": _f(df["m2_price"].median(), 1),
            "model_neigh_m2": _f(X["neigh_m2"].iloc[0], 1),
        }

        pool, scope = neigh_df, "mahalle"
        if len(pool) < 4:
            pool, scope = dist_df, "ilçe"
        sim = (np.abs(pool["size"] - data["size"]) / max(data["size"], 1)
               + 0.35 * np.abs(pool["room_count"] - data["room_count"])
               + 0.25 * np.abs(pool["salon_count"] - data["salon_count"])
               + np.abs(pool["age"] - data["age"]) / 40
               + 0.5 * (pool["type"] != data["type"]))
        comps = pool.assign(_s=sim).nsmallest(6, "_s")
        comparables = [{
            "price": _f(r["price"], 0), "size": int(r["size"]), "room": _room_label(r["room_count"], r["salon_count"]),
            "age": int(r["age"]), "floor": _f(r["floor"], 0), "type": r["type"].replace("Kiralık ", ""),
            "neighborhood": r["neighborhood"], "district": r["district"], "m2_price": _f(r["m2_price"], 1),
        } for _, r in comps.iterrows()]

        return {
            "prediction": _f(pred, 0),
            "low": _f(pred * np.exp(q_lo), 0),
            "high": _f(pred * np.exp(q_hi), 0),
            "m2_price": _f(pred / data["size"], 1),
            "percentile_in_district": _f((dist_df["price"] < pred).mean() * 100, 0),
            "location": location,
            "histogram": {"edges": [_f(e, 0) for e in edges], "counts": counts.tolist(), "marker": marker},
            "comparables": comparables,
            "comparables_scope": scope,
            "model": self.bundle["evaluation"]["best"],
        }

    # ---- piyasa ---------------------------------------------------------- #
    def market(self, district: str | None = None) -> dict:
        df_all = self.df
        df = df_all[df_all["district"] == district] if district else df_all

        dstats = (df_all.groupby("district")
                  .agg(count=("price", "size"), median_rent=("price", "median"), median_m2=("m2_price", "median"))
                  .reset_index())

        rooms = (df.groupby(["room_count", "salon_count", "room_label"])
                 .agg(count=("price", "size"), median_rent=("price", "median"))
                 .reset_index())
        rooms = rooms[rooms["count"] >= 5].sort_values(["room_count", "salon_count"]).head(10)

        types = (df.groupby("type").agg(count=("price", "size"), median_rent=("price", "median"))
                 .reset_index().sort_values("count", ascending=False))

        bins = [-1, 5, 10, 20, 30, 200]
        labels = ["0-5", "6-10", "11-20", "21-30", "31+"]
        age = (df.assign(bucket=pd.cut(df["age"], bins=bins, labels=labels))
               .groupby("bucket", observed=False)
               .agg(count=("price", "size"), median_rent=("price", "median"), median_m2=("m2_price", "median"))
               .reset_index())

        sample = df.sample(min(1200, len(df)), random_state=1)
        neigh = (df.groupby(["district", "neighborhood"])
                 .agg(count=("price", "size"), median_rent=("price", "median"), median_m2=("m2_price", "median"))
                 .reset_index())
        neigh = neigh[neigh["count"] >= 3].sort_values("median_m2", ascending=False).head(15)

        return {
            "scope": district or "Tüm İstanbul",
            "kpi": {
                "count": int(len(df)),
                "median_rent": _f(df["price"].median(), 0),
                "median_m2": _f(df["m2_price"].median(), 1),
                "avg_size": _f(df["size"].mean(), 0),
                "avg_age": _f(df["age"].mean(), 0),
            },
            "districts": [{"district": r["district"], "count": int(r["count"]),
                           "median_rent": _f(r["median_rent"], 0), "median_m2": _f(r["median_m2"], 1)}
                          for _, r in dstats.iterrows()],
            "rooms": [{"label": r["room_label"], "count": int(r["count"]), "median_rent": _f(r["median_rent"], 0)}
                      for _, r in rooms.iterrows()],
            "types": [{"label": r["type"].replace("Kiralık ", ""), "count": int(r["count"]),
                       "median_rent": _f(r["median_rent"], 0)} for _, r in types.iterrows()],
            "age": [{"bucket": str(r["bucket"]), "count": int(r["count"]), "median_rent": _f(r["median_rent"], 0),
                     "median_m2": _f(r["median_m2"], 1)} for _, r in age.iterrows()],
            "scatter": [[int(r["size"]), _f(r["price"], 0)] for _, r in sample.iterrows()],
            "neighborhoods": [{"district": r["district"], "neighborhood": r["neighborhood"], "count": int(r["count"]),
                               "median_rent": _f(r["median_rent"], 0), "median_m2": _f(r["median_m2"], 1)}
                              for _, r in neigh.iterrows()],
        }

    def model_report(self) -> dict:
        return self.bundle["evaluation"]

