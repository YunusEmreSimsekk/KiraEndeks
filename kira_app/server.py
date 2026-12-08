"""KiraEndeks web sunucusu.

Çalıştırma (proje kök klasöründen):
    python -m kira_app.server
Ardından tarayıcıda http://127.0.0.1:8000 adresini açın.
"""
from __future__ import annotations

from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .kira_model import KiraPredictor

STATIC_DIR = Path(__file__).resolve().parent / "static"

app = FastAPI(title="KiraEndeks", description="İstanbul kira tahmin servisi")
predictor = KiraPredictor()


class PredictIn(BaseModel):
    district: str
    neighborhood: str
    type: str = "Kiralık Daire"
    room_count: int = Field(2, ge=0, le=10)
    salon_count: int = Field(1, ge=0, le=4)
    size: int = Field(100, ge=20, le=1000)
    age: int = Field(10, ge=0, le=100)
    floor: Optional[float] = Field(None, ge=-2, le=50)


@app.get("/api/meta")
def meta():
    return predictor.meta()


@app.post("/api/predict")
def predict(body: PredictIn):
    if not predictor.is_valid_location(body.district, body.neighborhood):
        raise HTTPException(422, "Seçilen ilçe ve mahalle eşleşmiyor.")
    return predictor.predict(body.model_dump())


@app.get("/api/market")
def market(district: Optional[str] = Query(None)):
    if district and district not in predictor.neigh_by_district:
        raise HTTPException(404, "İlçe bulunamadı.")
    return predictor.market(district or None)


@app.get("/api/model")
def model_report():
    return predictor.model_report()


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/portfolio")
def portfolio():
    return FileResponse(STATIC_DIR / "portfolio.html")


if __name__ == "__main__":
    import uvicorn

    print("KiraEndeks çalışıyor:  http://127.0.0.1:8000")
    uvicorn.run(app, host="127.0.0.1", port=8000)

