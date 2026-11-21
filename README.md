# EU Electricity & Gas Prices incl. Taxes and Components

Official **Eurostat electricity and gas prices** for households and businesses across European countries, as clean JSON rows:

- **Prices** (half-yearly, periods like `2025-S1`) by consumption band and tax level: excluding taxes, excluding VAT, all taxes included.
- **Price components** (yearly): how the price splits into **energy & supply, network costs, taxes, fees, levies and charges, VAT** and their sub-items (renewable taxes, capacity taxes, environmental taxes, nuclear taxes …).
- Electricity and gas, household and non-household consumers, in EUR, national currency or PPS.

No API key; data comes straight from the Eurostat dissemination API (JSON-stat), flattened into one row per observation with codes **and** human-readable labels.

## Use cases

- **Energy procurement & site selection:** compare what a business in band IC pays in Germany vs. France vs. Spain, with and without taxes
- **Cost analysis:** see whether price changes come from wholesale energy, network tariffs or taxes and levies
- **Consulting, research & media:** reproducible country comparisons without manual Eurostat downloads
- **AI agents & dashboards:** a reliable tool for "what is the electricity price for industry in Italy?"

## Datasets

| Code | Content | Frequency |
|---|---|---|
| `nrg_pc_205` | Electricity, non-household consumers | half-yearly |
| `nrg_pc_204` | Electricity, household consumers | half-yearly |
| `nrg_pc_203` | Gas, non-household consumers | half-yearly |
| `nrg_pc_202` | Gas, household consumers | half-yearly |
| `nrg_pc_205_c` / `nrg_pc_204_c` | Electricity price components (non-household / household) | yearly |
| `nrg_pc_203_c` / `nrg_pc_202_c` | Gas price components (non-household / household) | yearly |

## Input examples

Business electricity prices (band IC, all taxes) for four countries since 2023:

```json
{
  "datasets": ["nrg_pc_205"],
  "countries": ["DE", "FR", "IT", "ES"],
  "since": "2023",
  "nrg_cons": ["MWH500-1999"],
  "tax": ["I_TAX"],
  "currency": ["EUR"]
}
```

Price breakdown of household electricity in the EU average and Germany:

```json
{ "datasets": ["nrg_pc_204_c"], "countries": ["EU27_2020", "DE"], "since": "2022", "currency": ["EUR"] }
```

Filters are optional: leave a list empty to get all values. Filters are only sent to datasets that have that dimension (`tax` → price datasets, `nrg_prc` → component datasets, `unit` → price datasets and gas component datasets); ignored filters are logged.

## Output example

```json
{
  "dataset": "nrg_pc_205_c",
  "datasetLabel": "Electricity prices components for non-household consumers",
  "energy": "electricity",
  "consumer": "non-household",
  "frequency": "yearly",
  "period": "2024",
  "geo": "DE",
  "geoName": "Germany",
  "consumptionBand": "TOT_KWH",
  "consumptionBandLabel": "Consumption of kWh - all bands",
  "component": "NRG_SUP",
  "componentLabel": "Energy and supply",
  "currency": "EUR",
  "currencyLabel": "Euro",
  "value": 0.1204,
  "flag": null,
  "updated": "2026-10-16T11:00:00+0200",
  "sourceUrl": "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nrg_pc_205_c?lang=en&geo=DE&sinceTimePeriod=2024",
  "source": "Eurostat (European Commission)"
}
```

- `value` is the price per unit (`unit`, usually per kWh). Missing values are `null`, never 0; a published `0` (e.g. a component that does not apply) stays `0`.
- `flag` is the Eurostat status flag when present (e.g. `p` provisional, `e` estimated, `c` confidential). Cells with a flag but no value are only output with `includeEmpty: true`.
- Price datasets carry `tax` (`X_TAX`, `X_VAT`, `I_TAX`) and `product`; component datasets carry `component`.

## How it works

One request per selected dataset to the official Eurostat API, filtered server-side by your countries, periods and codes. Requests are sequential with a delay and retried on temporary errors. If Eurostat returns an error (e.g. an unknown code) the run fails with Eurostat's message; if the response format is not recognised it fails instead of returning wrong data.

## Data source & terms

Source: Eurostat, European Commission. Eurostat data may be reused, including commercially, provided the source is acknowledged ([Eurostat copyright notice](https://ec.europa.eu/eurostat/help/copyright-notice)). When you publish results, cite the source with the dataset code, link and access date, and state that the data were extracted and reshaped, e.g.:

> Source: Eurostat, dataset nrg_pc_205 (https://ec.europa.eu/eurostat/databrowser/view/nrg_pc_205/default/table), accessed 2026-11-21. Data extracted and reshaped by <your organisation>; Eurostat has no responsibility for the processed data.
 This Actor is not affiliated with or endorsed by Eurostat or the European Commission.

---

## 日本語の概要

Eurostat（欧州委員会統計局）の公式 API から、EU 各国の電力・ガス料金（家庭用・非家庭用、消費量帯別、税抜き/税込み）と、料金の内訳（エネルギー・供給、ネットワーク費用、税・賦課金、VAT など）を JSON で取得します。欧州拠点の電力調達やコスト分析、国別比較に使えます。利用時は出典（Eurostat）を明記してください。
