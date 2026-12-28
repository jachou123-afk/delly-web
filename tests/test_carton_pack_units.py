"""Pack counts, weight scope and round trips through a simulated sheet."""
import pytest
from cost_audit import calculate

from test_v74_safety import ns
from test_v74_ui import paste, save_button


@pytest.mark.parametrize(("body", "unit", "count", "price", "grams", "kg"), [
    ("（8個/1桶）\n箱数：36桶\n单价：10元\n箱重：约12kg", "桶", 36, 10, 0, 12),
    ("帶雷射標（4包/提）\n每箱數量:20提（3箱起訂）\n單提價格:8元\n整箱重量:16kg", "提", 20, 8, 0, 16),
    ("带镭射标（3双/套）\n每箱数量:80套\n单套价格:9元\n单套重量:140g", "套", 80, 9, 140, 0),
    ("每箱數量:80套\n每套價格:9元\n每套重量:0.14kg", "套", 80, 9, 140, 0),
])
def test_pack_units_round_trip(body, unit, count, price, grams, kg):
    raw = "測試商品\n型號:TEST-PACK\n" + body
    fields, _ = ns["parse_text"](raw)
    assert not fields["issues"]
    assert (fields["qty_unit"], fields["qty"], fields["price"]) == (unit, count, price)
    assert (fields["unit_weight_g"], fields["weight"]) == (grams, kg)
    app = paste(raw, select_source=False)
    assert next(s for s in app.selectbox if s.label.startswith("装箱及計價單位")).value == unit
    next(s for s in app.selectbox if s.label == "📂 分頁").set_value("S生活用品")
    next(s for s in app.selectbox if s.label == "🏷️ 廠商").set_value("v多品村")
    next(c for c in app.checkbox if c.label.startswith("我已逐欄對照原文")).check()
    save_button(app).click().run()
    assert not app.exception and app.session_state["test_save_calls"] == 1
    rows = app.session_state["test_saved_rows"]
    assert rows[0][7] == f"重量g/{unit}"
    assert rows[2][1] == f"裝箱 {count}{unit}/箱"
    assert rows[1][7].count("1.05") == 1
    evidence = app.session_state["test_evidence"]
    assert evidence["raw"] == raw and evidence["inputs"]["unit"] == unit
    assert calculate(evidence["inputs"], "v多品村")["weight"][0] > 0


@pytest.mark.parametrize("body", [
    "每箱數量:24包\n單提價格:7元\n箱重:10kg",
    "每箱數量:24提\n單包價格:7元\n箱重:10kg",
    "每箱數量:24提/240包\n單提價格:7元\n箱重:10kg",
    "每箱數量:24桶\n單桶價格:7元/個\n箱重:10kg",
    "每箱數量:24\n單桶價格:7元\n箱重:10kg",
    "每箱數量:24雙\n單雙價格:7元\n單套重量:150g",
    "每箱數量:24套\n單套價格:7元\n單套重量:150g\n每套重量:160g",
])
def test_inconsistent_pack_basis_is_blocked(body):
    fields, _ = ns["parse_text"]("測試商品\n型號:TEST-PACK\n" + body)
    assert fields["issues"]
