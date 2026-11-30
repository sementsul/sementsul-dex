"""Extract comparable metrics from freqtrade backtest zips."""

import glob
import json
import os
import zipfile

rows = []
for z in sorted(glob.glob("user_data/backtest_results/*.zip")):
    with zipfile.ZipFile(z) as zf:
        names = [n for n in zf.namelist() if n.endswith(".json")]
        if not names:
            continue
        payload = json.loads(zf.read(names[0]))
    for strat, s in payload.get("strategy", {}).items():
        rows.append(
            {
                "strategy": strat,
                "trades": s.get("total_trades"),
                "profit_abs": round(s.get("profit_total_abs", 0), 2),
                "profit_pct": round(s.get("profit_total", 0) * 100, 2),
                "win_pct": round(s.get("winrate", 0) * 100, 1),
                "dd_account": round(s.get("max_drawdown_account", 0) * 100, 2),
                "dd_abs": round(s.get("max_drawdown_abs", 0), 2),
                "sharpe": round(s.get("sharpe", 0), 2),
                "calmar": round(s.get("calmar", 0), 2),
                "avg_dur_min": round(
                    sum(t["trade_duration"] for t in s.get("trades", []))
                    / max(1, len(s.get("trades", []))),
                    0,
                ),
            }
        )

seen = set()
print("strategy      trades  profit$  profit%  win%   maxDD%   sharpe  calmar  avg_days")
print("-" * 82)
for r in rows:
    key = (r["strategy"], r["trades"], r["profit_abs"])
    if key in seen:
        continue
    seen.add(key)
    print(
        f"{r['strategy']:<13}{r['trades']:>7}{r['profit_abs']:>9}"
        f"{r['profit_pct']:>9}{r['win_pct']:>7}{r['dd_account']:>9}"
        f"{r['sharpe']:>8}{r['calmar']:>8}{r['avg_dur_min']/1440:>10.0f}"
    )

# per-trade detail for the base variant
print("")
print("=== DipBuy individual trades ===")
for z in sorted(glob.glob("user_data/backtest_results/*.zip")):
    with zipfile.ZipFile(z) as zf:
        names = [n for n in zf.namelist() if n.endswith(".json")]
        if not names:
            continue
        payload = json.loads(zf.read(names[0]))
    s = payload.get("strategy", {}).get("DipBuy")
    if not s:
        continue
    print(f"pair         entry            exit             dur_d  profit%")
    for t in sorted(s["trades"], key=lambda x: x["open_date"]):
        print(
            f"{t['pair']:<13}{t['open_date'][:10]:<17}{t['close_date'][:10]:<17}"
            f"{t['trade_duration']/1440:>6.0f}{t['profit_pct']:>9.1f}"
        )
    break