"""Same rule but WITH a take-profit, to isolate what the exit rule changes."""

from freqtrade.strategy import IntParameter

from dipbuy import DipBuy


class DipBuyTP(DipBuy):
    """Identical entry, but exits at +20% instead of holding forever."""

    minimal_roi = {"0": 0.20}
    stoploss = -0.99


class DipBuyTP10(DipBuyTP):
    """Exits at +10%."""

    minimal_roi = {"0": 0.10}


class DipBuySL(DipBuyTP):
    """Exits at +20% or -15% stoploss."""

    minimal_roi = {"0": 0.20}
    stoploss = -0.15