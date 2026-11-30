"""Copy the audit's key scripts into the project so results are reproducible."""

import shutil
from pathlib import Path

src = Path(r"C:\Users\Геннадий\bots-audit\freqtrade")
dst = Path("bots-audit")
dst.mkdir(exist_ok=True)

for name in ["dipbuy.py", "dipbuy_variants.py", "metrics.py", "trades.py", "bh.py"]:
    for p in [src / name, src / "user_data" / "strategies" / name]:
        if p.exists():
            shutil.copy2(p, dst / name)
            print(f"copied {p.name}")
            break

shutil.copy2(src / "dipbuy-config.json", dst / "dipbuy-config.json")
print("copied dipbuy-config.json")