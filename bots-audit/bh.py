import glob
import os

import pandas as pd

d = "user_data/data/binance"
rows = []
for p in sorted(glob.glob(d + "/*-1h.feather")):
    try:
        df = pd.read_feather(p)
    except Exception:
        continue
    if len(df) < 100:
        continue
    sym = os.path.basename(p).split("-")[0]
    first = float(df["close"].iloc[0])
    last = float(df["close"].iloc[-1])
    rows.append((sym, first, last, (last / first - 1) * 100, len(df)))

print("=== buy & hold over the same window ===")
print("pair          first        last      B&H %   candles")
for r in rows:
    print(f"{r[0]:<12}{r[1]:>10.2f}{r[2]:>12.2f}{r[3]:>9.1f}%{r[4]:>9}")

if rows:
    avg = sum(r[3] for r in rows) / len(rows)
    print("")
    print(f"equal-weight average B&H: {avg:.1f}%")