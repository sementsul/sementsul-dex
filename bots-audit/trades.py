"""Dump per-trade detail for the base DipBuy variant, tolerant of schema."""

import glob
import json
import zipfile

target = None
for z in sorted(glob.glob("user_data/backtest_results/*.zip")):
    with zipfile.ZipFile(z) as zf:
        names = [n for n in zf.namelist() if n.endswith(".json")]
        if not names:
            continue
        payload = json.loads(zf.read(names[0]))
    strats = payload.get("strategy", {})
    if "DipBuy" in strats:
        target = strats["DipBuy"]

if not target:
    print("no DipBuy payload found")
    raise SystemExit

trades = target.get("trades", [])
if trades:
    print("trade keys:", sorted(trades[0].keys()))
    print("")

print("pair         entry            exit             dur_d   profit%   profit_abs")
for t in sorted(trades, key=lambda x: x.get("open_date", "")):
    pct = t.get("profit_pct")
    if pct is None:
        ratio = t.get("profit_ratio", 0)
        pct = ratio * 100
    print(
        f"{t.get('pair', '?'):<13}{t.get('open_date', '')[:10]:<17}"
        f"{t.get('close_date', '')[:10]:<17}"
        f"{t.get('trade_duration', 0) / 1440:>6.0f}{pct:>10.1f}"
        f"{t.get('profit_abs', 0):>13.2f}"
    )