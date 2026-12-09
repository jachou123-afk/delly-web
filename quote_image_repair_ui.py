"""Standalone image repair for saved quotes; never creates a dispatch batch."""
from collections import Counter

import streamlit as st

from dispatch_manager import digest
from dispatch_storage import MAX_IMAGE_MB, MAX_NAS_ORIGINAL_MB
from nas_dispatch_storage import NasDispatchStore
from image_limits import MAX_PRODUCT_ORIGINALS
from product_image_ui import clear_library_cache, render_quote_images
from quote_image_repair import (prepare_image_repair, save_image_repair,
                                save_existing_nas_image_repair)
from quote_image_repair_batch_ui import render_batch_image_repair
from quote_image_inspection_ui import render_image_inspection
from quote_image_append_ui import render_append_original
from quote_image_source_refresh_ui import render_binding_source_refresh


PREFIX = "quote_image_repair_"


def render_image_repair(get_store, *, get_paced_store=None):
    st.subheader("商品補圖")
    st.caption("商品已存入雲表，但圖片保存失敗時，在這裡單獨補圖。保存後會讀回核對，不需要重新新增商品。")
    render_batch_image_repair(get_store, get_paced_store=get_paced_store)
    with st.form(PREFIX + "search"):
        query = st.text_input("搜尋已保存商品（NO、貨號或品名）", key=PREFIX + "query")
        search = st.form_submit_button("搜尋商品")
    if search:
        selector_generation = st.session_state.get(PREFIX + "selector_generation", 0)
        st.session_state.pop(PREFIX + "target_" + str(selector_generation), None)
        st.session_state[PREFIX + "selector_generation"] = selector_generation + 1
        st.session_state.pop(PREFIX + "plan", None)
        st.session_state.pop(PREFIX + "report", None)
        st.session_state.pop(PREFIX + "matches", None)
        st.session_state.pop(PREFIX + "target", None)
        if not query.strip():
            st.warning("請先輸入 NO、貨號或品名。")
        else:
            try:
                with st.spinner("讀取原雲表商品…"):
                    products = get_store().catalog()
                counts = Counter(p["identity"] for p in products)
                term = query.strip().casefold()
                matches = [p for p in products if any(term in str(p.get(field, "")).casefold()
                           for field in ("no", "code", "supplier_code", "name"))]
                if len(matches) > 50:
                    st.warning("符合的商品超過 50 款，請輸入更完整的 NO 或貨號。")
                else:
                    st.session_state[PREFIX + "matches"] = [p for p in matches if counts[p["identity"]] == 1]
                    if any(counts[p["identity"]] > 1 for p in matches):
                        st.error("有商品 NO 重複，已停止提供該商品的補圖選項。")
                    if not matches:
                        st.info("找不到符合的商品，請確認 NO 或貨號。")
            except Exception as exc:
                st.error(f"商品讀取未完成：{exc}")

    products = st.session_state.get(PREFIX + "matches", [])
    if not products:
        return
    by_id = {p["identity"]: p for p in products}
    target_key = PREFIX + "target_" + str(st.session_state.get(PREFIX + "selector_generation", 0))
    chosen = st.selectbox("選擇要補圖的商品", list(by_id), key=target_key,
                          format_func=lambda identity: " · ".join(str(by_id[identity].get(k, ""))
                          for k in ("identity", "supplier_code", "name", "vendor")))
    plan = st.session_state.get(PREFIX + "plan")
    if plan and plan["source"]["identity"] != chosen:
        st.session_state.pop(PREFIX + "plan", None)
        st.session_state.pop(PREFIX + "report", None)
        plan = None
    if st.button("載入本款補圖資料", key=PREFIX + "load"):
        st.session_state.pop(PREFIX + "plan", None)
        st.session_state.pop(PREFIX + "report", None)
        plan = None
        try:
            with st.spinner("重新核對商品與既有圖片配對…"):
                store = get_store()
                plan = prepare_image_repair(store, chosen)
                plan["nas_originals"] = (isinstance(store, NasDispatchStore)
                    and store.nas_config is not None and not store.nas_config_error)
            st.session_state[PREFIX + "plan"] = plan
            st.session_state[PREFIX + "generation"] = st.session_state.get(PREFIX + "generation", 0) + 1
        except Exception as exc:
            st.error(f"尚未載入補圖資料：{exc}")
    if not plan:
        return

    source = plan["source"]
    st.markdown(f"**{source['identity']} · {source.get('supplier_code', '')} · {source['name']}**")
    st.caption(f"廠商：{source.get('vendor', '')}；原雲表：{source['category']} 第 {source['row']} 列。")
    binding = plan.get("binding")
    if binding:
        st.info(f"這款已有 {len(binding['assets'])} 張綁定圖片。上傳同一組原圖可讀回核對；此入口不替換既有不同圖片。")
    image_key = PREFIX + "uploads_" + digest([plan["snapshot_digest"], st.session_state.get(PREFIX + "generation", 0)])[:20]
    nas_originals = plan.get("nas_originals") is True
    max_mb = MAX_NAS_ORIGINAL_MB if nas_originals else MAX_IMAGE_MB
    pixel_caption = ""
    if nas_originals:
        import dispatch_storage
        jpeg_limit = getattr(dispatch_storage, "MAX_NAS_JPEG_PIXELS", dispatch_storage.MAX_JPEG_PIXELS)
        pixel_caption = f"NAS JPEG 上限 {jpeg_limit // 10000} 萬像素。"
    assets, errors = render_quote_images(image_key, title="本款原圖（只補圖片）",
                                         caption=f"每款最多 {MAX_PRODUCT_ORIGINALS} 張原圖，單張 {max_mb} MiB（超過 2 MiB 需使用 NAS 商品圖庫）。{pixel_caption}請核對圖片上的型號與上方商品一致。",
                                         nas_originals=nas_originals)
    selection = digest([plan["snapshot_digest"], [a["sha256"] for a in assets], errors])
    if st.session_state.get(PREFIX + "report_selection") != selection:
        st.session_state.pop(PREFIX + "report", None)
    for error in errors:
        st.error(error)
    render_image_inspection(get_store, plan, assets, selection_errors=bool(errors))
    refresh_pending = render_binding_source_refresh(get_store, plan)
    if not refresh_pending:
        render_append_original(get_store, plan, assets, selection_errors=bool(errors))
    st.caption("只保存本款原圖與商品配對；不修改品名、價格、原文或發送狀態。失敗時保留本次圖片，可再次按保存重試。")
    save_clicked = st.button("只保存本款圖片", key=PREFIX + "save", disabled=not assets or bool(errors))
    st.caption("已透過 NAS 檔案管理放入原圖時，可改用下方核對：只讀取原圖並核對後綁定，不重新上傳；缺檔或不一致會停止。")
    existing_clicked = st.button("只核對 NAS 已存在的本款原圖", key=PREFIX + "existing_nas",
                                 disabled=not assets or bool(errors))
    if save_clicked or existing_clicked:
        st.session_state.pop(PREFIX + "report", None)
        try:
            with st.spinner("保存圖片並讀回核對…"):
                saver = save_existing_nas_image_repair if existing_clicked else save_image_repair
                report = saver(get_store(), plan, assets, actor="報價補圖操作者")
            st.session_state[PREFIX + "report"] = report
            st.session_state[PREFIX + "report_selection"] = selection
            if report and all(row["結果"] in {"已綁定", "已存在"} for row in report):
                clear_library_cache()
        except Exception as exc:
            st.error(f"圖片尚未確認完成：{exc}")
    report = st.session_state.get(PREFIX + "report")
    if report:
        st.dataframe(report, hide_index=True, width="stretch")
        if all(row["結果"] in {"已綁定", "已存在"} for row in report):
            st.success(f"{source['no']} 圖片已保存並完成讀回核對；原商品與原文保留。")
        else:
            st.error("圖片尚未全部保存，請查看原因。可重試保存圖片，不要重新新增商品。")
