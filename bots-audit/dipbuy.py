# The user's rule, expressed as a freqtrade strategy, so the real engine can
# test it instead of my hand-written loop.
#
# Rule:
#   1. watch popular tokens
#   2. when one drops hard -> buy 10% of balance
#   3. never buy that token again
#   4. wait for it to recover
#
# freqtrade does not have a natural "never again" concept, so that part is
# implemented with the trade-logic below: once a pair has an exited trade, it
# is blocked for further entries. That is faithful to the rule.
from datetime import datetime

import talib.abstract as ta
from pandas import DataFrame

from freqtrade.strategy import IStrategy, IntParameter


class DipBuy(IStrategy):
    """Buy after a % drop from a rolling high, no repeat entry per pair."""

    INTERFACE_VERSION = 3

    timeframe = "1h"

    # Rule 2: 10% of the available balance per entry.
    stake_amount = "10%"
    tradable_balance_ratio = 0.99
    max_open_trades = 8

    # Rule 3: never buy the same token again.
    # 0 means "do not re-enter a pair that had an exited trade".
    position_adjustment_enable = False

    # Rule 4: no exit signal beyond ROI - "wait until it grows".
    # 100 = effectively never; set to 0.20 for the take-profit variant.
    minimal_roi = {"0": 100.0}

    stoploss = -0.99  # "wait" means we do not stop out

    # drop threshold from the rolling high
    drop_pct = IntParameter(10, 40, default=25, space="buy")
    lookback = IntParameter(48, 240, default=168, space="buy")

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        roll_window = int(self.lookback.value)
        dataframe["roll_high"] = dataframe["high"].rolling(roll_window).max()
        dataframe["drop_from_high"] = 1 - (dataframe["close"] / dataframe["roll_high"])
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=14)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["drop_from_high"] >= (self.drop_pct.value / 100))
            & (dataframe["volume"] > 0),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        # No technical exit: the rule says "wait until it grows".
        return dataframe

    def confirm_trade_entry(self, pair, order_type, amount, rate, time_in_force,
                            current_time, entry_tag, side, **kwargs) -> bool:
        """Refuse a second entry on a pair that already closed a trade."""
        from freqtrade.persistence import Trade

        prior = Trade.get_trades_proxy(pair=pair, is_open=False)
        if prior:
            return False
        return True