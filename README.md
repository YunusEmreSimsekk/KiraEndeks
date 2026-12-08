# KiraEndeks — İstanbul Kira Tahmini

hepsiemlak ilan verileriyle eğitilmiş, Endeksa "Evimin Değeri" tarzında web arayüzüne sahip kira tahmin uygulaması.

## Çalıştırma

```bash
pip install -r requirements.txt
python -m kira_app.server
```

Tarayıcıda **http://127.0.0.1:8000** adresini açın.
(Grafikler, harita ve yazı tipi CDN'den yüklendiği için internet bağlantısı gerekir.)

Modeli yeniden eğitmek için:

```bash
python -m kira_app.train
```

## Sayfalar

| Sayfa | İçerik |
|---|---|
| **Kiramı Öğren** | 3 adımlı sihirbaz (Konum → Konut → Detaylar). Sonuçta tahmini kira ve aralığı, m² kira değeri, mahalle/ilçe/İstanbul karşılaştırması, ilçedeki kira dağılımı, mahalle profili, harita ve benzer ilanlar gösterilir |
| **Piyasa Analizi** | İlçe filtresi, temel göstergeler, ilçelere göre m² kira, kira haritası, oda tipine ve bina yaşına göre kira, metrekare-kira ilişkisi, en pahalı mahalleler |
| **Model Performansı** | R², MAE, % hata, gerçek ve tahmin karşılaştırması, hata dağılımı, özellik önemleri, model karşılaştırması |

## Yapı

```
kira_app/
  kira_model.py   veri temizleme, sızıntısız özellikler, eğitim, tahmin, istatistikler
  server.py       FastAPI (API + statik dosyalar)
  train.py        yeniden eğitim
  static/         index.html, style.css, app.js
  artifacts/      kira_model.joblib (eğitilmiş model)
```

API: `GET /api/meta`, `POST /api/predict`, `GET /api/market?district=`, `GET /api/model`

## Model notları
- Aykırı değerler (kira < 5.000 veya > 400.000 TL, alan < 20 veya > 1.000 m² vb.) filtrelenir.
- Eski modeldeki `price / size` özelliği hedefi sızdırıyordu. Artık mahalle ve ilçe m² kira seviyeleri yalnızca eğitim verisinden, out-of-fold yöntemiyle ve yumuşatılmış medyan olarak hesaplanıyor.
- Hedef log(kira) olarak modellenir. Random Forest ve Gradient Boosting karşılaştırılır, daha iyi olan seçilir.
- Eski terminal scriptleri (`tahmin.py`, `mlkiratahmin.py`) yerinde duruyor.

