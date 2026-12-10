"""Synthetic per-roll quotations. The Streamlit form test uses fake storage."""

from decimal import Decimal, ROUND_HALF_UP

import pytest

from cost_audit import calculate
from test_v74_safety import ns
from test_v74_ui import paste, save_button


ROLL_QUOTE = """測試廚房擦拭紙
型號:TEST-ROLL
帶雷射標（20片/卷）
每箱數量:72卷
單卷價格:12.5元
整箱重量:17.2kg"""


@pytest.mark.parametrize(("carton", "price"), [
    ("72卷", "單卷價格:12.5元"),
    ("72捲", "单捲价格:12.5元"),
    ("72卷/箱（20片/卷）", "單捲價格:12.5元/卷"),
    ("72捲", "價格:12.5元／卷"),
])
def test_per_roll_quote_preserves_explicit_carton_and_piece_spec(carton, price):
    raw = ROLL_QUOTE.replace("72卷", carton).replace("單卷價格:12.5元", price)
    common, products = ns["parse_text"](raw)
    assert products == [{"name": "測試廚房擦拭紙", "code": "TEST-ROLL"}]
    assert (common["price"], common["price_unit"]) == (12.5, "卷")
    assert (common["qty"], common["qty_unit"], common["weight"]) == (72, "卷", 17.2)
    assert "20片/卷" in common["extra_tags"]
    assert common["raw_text"] == raw
    assert ns["cost_blockers"](12.5, 72, 17.2, 0, 0, 9, 5, common["issues"], "卷", "卷") == []


@pytest.mark.parametrize(("carton", "price", "blocker"), [
    ("1440片", "單卷價格:12.5元", "裝箱量以片標示"),
    ("72盒", "單卷價格:12.5元", "計價與裝箱單位不同"),
    ("72卷/20片", "單卷價格:12.5元", "裝箱量含多個數量或單位"),
    ("72卷/片", "單卷價格:12.5元", "裝箱量含多個數量或單位"),
    ("72卷/箱，1440片", "單卷價格:12.5元", "裝箱量含多個數量或單位"),
    ("72卷/20盒", "單卷價格:12.5元", "裝箱量含多個數量或單位"),
    ("72-75卷", "單卷價格:12.5元", "裝箱量含範圍"),
    ("72卷", "單卷價格:12.5元／片", "價格前後計價單位不同"),
    ("72卷", "單卷價格:12.5元/卷/片", "價格含多個計價單位"),
    ("72卷", "單卷價格:12.5元/盒", "價格前後計價單位不同"),
])
def test_conflicting_purchase_units_stop_the_cost(carton, price, blocker):
    raw = ROLL_QUOTE.replace("72卷", carton).replace("單卷價格:12.5元", price)
    common, _ = ns["parse_text"](raw)
    reasons = ns["cost_blockers"](
        common["price"], common["qty"], 17.2, 0, 0, 9, 5, common["issues"],
        common["price_unit"], common["qty_unit"],
    )
    assert any(blocker in reason for reason in reasons)


def test_inline_roll_units_use_existing_field_expansion():
    raw = "測試捲紙 產品尺寸14x9cm 裝箱72卷 每捲價格12.5元"
    common, products = ns["parse_text"](raw)
    assert products == [{"name": "測試捲紙", "code": ""}]
    assert (common["price"], common["price_unit"], common["qty"], common["qty_unit"]) == (12.5, "卷", 72, "卷")
    assert common["prod_size"] == "14x9cm"
    assert common["raw_text"] == raw
    assert common["issues"] == []


def test_cost_audit_keeps_per_roll_price_and_weight():
    result = calculate(
        dict(price="12.5", qty="72", unit="卷", carton_kg="17.2", unit_g="0",
             dom_rate="0", intl_rate="9", ex_rate="5"),
        "v多品村",
    )
    weight, international, cost = (result[field][0] for field in ("weight", "international", "cost"))
    assert (weight, international, cost) == tuple(map(Decimal, ("250.84", "2.26", "73.8")))
    tiers = [
        (cost / Decimal(divisor)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        for divisor in ("0.9", "0.87", "0.85", "0.8")
    ]
    assert tiers == list(map(Decimal, ("82.0", "84.8", "86.8", "92.3")))


def test_ui_saves_roll_labels_price_formulas_and_unmodified_source():
    raw = ROLL_QUOTE.replace("單卷價格", "單捲價格")
    app = paste(raw, select_source=False)
    next(field for field in app.sidebar.number_input if field.label == "匯率").set_value(5.0).run()
    unit = next(field for field in app.selectbox if field.label.startswith("装箱及計價單位"))
    assert unit.value == "卷"
    next(field for field in app.selectbox if field.label == "📂 分頁").set_value("G正版")
    next(field for field in app.selectbox if field.label == "🏷️ 廠商").set_value("v多品村")
    next(field for field in app.checkbox if field.label.startswith("我已逐欄對照原文")).check()
    save_button(app).click().run()
    assert not app.exception
    assert app.session_state["test_save_calls"] == 1
    stored = app.session_state["test_saved_rows"]
    assert stored[0][7] == "重量g/卷"
    assert "計價單位：卷" in stored[1][1]
    assert "20片/卷" in stored[1][1]
    assert stored[1][6] == 12.5
    assert stored[2][1] == "裝箱 72卷/箱"
    assert "ROUNDUP((17.2/72)*1000*1.05,2)" in stored[1][7]
    for formula, divisor in zip(stored[1][2:6], ("0.9", "0.87", "0.85", "0.8")):
        assert f"/{divisor},1))" in formula
    evidence = app.session_state["test_evidence"]
    assert evidence["raw"] == raw
    assert evidence["inputs"]["unit"] == "卷"
    assert evidence["inputs"]["ex_rate"] == 5
    assert evidence["inputs"]["intl_rate"] == 9


def test_manual_roll_selection_cannot_relabel_carton_pieces():
    raw = ROLL_QUOTE.replace("72卷", "1440片")
    app = paste(raw)
    unit = next(field for field in app.selectbox if field.label.startswith("装箱及計價單位"))
    assert unit.value == ""
    unit.set_value("卷").run()
    assert not app.exception
    assert any("裝箱量以片標示" in error.value for error in app.error)
    assert save_button(app).disabled
