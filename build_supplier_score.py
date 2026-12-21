# -*- coding: utf-8 -*-
"""build_supplier_score.py —— 生成「供应商综合评估」数据，写入 data.json 的 supplier_score 键。

口径（2026-11-19 锁定）：
  综合分 = 准交率×35% + 逾期控制×25% + 规模贡献×20% + 产能负荷×10% + 新品准交率×10%
  （2026-11-19 二改：加入「在途订单数量」维度——订单规模越大且准交率越高，得分越高）

  准交率     : 采购部工作台 k3_live.json 的 suppliers（judge_std，工作台口径，照搬不修）
  逾期控制   : 逾期未交量÷当月在途，min-max 反向归一化 × 准交修正系数(0.5+0.5×rate)
  规模贡献   : 在途订单数量 min-max 正向归一化 × (准交率/100)
               —— 乘法而非加法：量大但准交低不加分，量小但准交满分也拿不到高分
  产能负荷   : 当月在途 ÷ (月产能 × 当月剩余天数比)；负荷越低分越高（有余量能接单）
  新品准交率 : 工作台 newRate（无新品分母给中性 50 分，不惩罚）

边界：在途为 0 不显示；核心/普通分组；无准交率不评分。

用法：
  python build_supplier_score.py            # 用现有 k3_live.json
  python build_supplier_score.py --refresh  # 先跑 build_k3live.py 刷新准交率再算
"""
import os, sys, json, datetime as dt
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data.json")
# 采购部工作台的准交率数据源（单一事实源，与工作台同源）
# 2026-12-08：12 月主看板已切到 build_dec_latest.py 12-07 产出，评分表同源对齐；
# 与 otd_from_k3.SOURCES 首项保持一致，避免同页出现 61.54% / 81.68% 两套数字。
K3LIVE = r"C:\Users\admin\Desktop\财年指标及数据\k3_live_202612.json"
BUILD_K3LIVE = r"C:\Users\admin\Desktop\财年指标及数据\build_k3live.py"
VENV_PY = r"C:\Users\admin\.workbuddy\binaries\python\envs\default\Scripts\python.exe"


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def main():
    if "--refresh" in sys.argv:
        import subprocess
        print("[score] 刷新准交率（build_k3live.py）…")
        r = subprocess.run([VENV_PY, BUILD_K3LIVE],
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode != 0:
            print("[score] 准交率刷新失败，沿用现有 k3_live.json")
            print((r.stdout or "")[-600:])
        else:
            print("[score] 准交率已刷新")

    d = load_json(DATA)
    k3 = load_json(K3LIVE)

    # 供应商准交率（工作台口径）
    otd = {}
    for s in k3.get("suppliers", []):
        name = str(s.get("name") or "").strip()
        if not name:
            continue
        otd[name] = {
            "rate": round(float(s.get("rate") or 0) * 100, 2),
            "ok": int(s.get("ok") or 0),
            "den": int(s.get("den") or 0),
            "rows": int(s.get("rows") or 0),
            "new_rate": round(float(s.get("newRate") or 0) * 100, 2),
            "new_ok": int(s.get("newOk") or 0),
            "new_den": int(s.get("newDen") or 0),
        }

    core = set(d.get("meta", {}).get("core_suppliers", []))
    cols = d.get("orders_cols", [])
    rows = d.get("orders_rows", [])
    ix = {c: i for i, c in enumerate(cols)}
    capacity = {c["short"]: float(c.get("month_cap") or 0)
                for c in d.get("capacity", [])}

    # 按供应商聚合：当月在途 / 逾期未交 / SPU
    this_m = "11月"   # 当月（与 meta.expect_month 可能对不上，用当月实际月份）
    import calendar
    _mn = dt.date.today().month
    this_m = "%d月" % _mn
    next_m = "%d月" % (_mn % 12 + 1)
    agg = defaultdict(lambda: {"cur": 0.0, "od": 0.0, "spus": set(), "new_cur": 0.0,
                               "docs": set(), "remain": 0.0, "next": 0.0, "new_spus": set()})
    for r in rows:
        s = r[ix["supplier_short"]] or "未标注"
        a = agg[s]
        rem = float(r[ix["remain"]] or 0)
        _mon = str(r[ix["month"]] or "")
        if _mon == this_m:
            a["cur"] += rem
        if _mon == next_m:
            a["next"] += rem
        a["remain"] += rem
        if r[ix["doc_no"]]:
            a["docs"].add(str(r[ix["doc_no"]]))
        a["spus"].add(str(r[ix["spu"]] or ""))
        # 在途新品：时效标签含 新品/新变体/爆款
        timing = str(r[ix.get("timing", 0)] or "") if "timing" in ix else ""
        if rem > 0 and any(k in timing for k in ("新品", "新变体", "爆款")):
            a["new_cur"] += rem
            a["new_spus"].add(str(r[ix["spu"]] or ""))
        try:
            od = int(r[ix["overdue_days"]] or 0)
        except (TypeError, ValueError):
            od = 0
        if od > 0:
            a["od"] += rem

    # 当月剩余产能比例
    today = dt.date.today()
    if today.month == 11:
        total_days, left_days = 30, max(1, 30 - today.day + 1)
    else:
        import calendar
        total_days = calendar.monthrange(today.year, today.month)[1]
        left_days = max(1, total_days - today.day + 1)
    ratio = left_days / total_days

    sups = [s for s in agg if agg[s]["cur"] > 0]

    def norm(vals, rev=False):
        lo, hi = min(vals), max(vals)
        if hi == lo:
            return lambda v: 50.0
        return (lambda v: (hi - v) / (hi - lo) * 100) if rev else \
               (lambda v: (v - lo) / (hi - lo) * 100)

    f_od = norm([agg[s]["od"] / max(agg[s]["cur"], 1) for s in sups], True)
    # 规模：在途订单数量（全部未收，含本月/下月）正向归一化
    f_size = norm([agg[s]["remain"] for s in sups], False)

    def load_score(v):
        """产能负荷：负荷越低分越高（有余量能接单），满产=0分"""
        if v <= 0:
            return 100.0
        if v >= 1.0:
            return 0.0
        return max(0.0, (1.0 - v) * 100)

    result = []
    for s in sups:
        o = otd.get(s)
        if not o:
            continue  # 无准交率不评分
        a = agg[s]
        rate = o["rate"]
        od_score = f_od(a["od"] / max(a["cur"], 1)) * (0.5 + 0.5 * rate / 100)
        load_ratio = a["cur"] / max(capacity.get(s, 0) * ratio, 1)
        ld_score = load_score(load_ratio)
        # 规模贡献：订单规模归一化 × 准交率（乘法，量大利薄不算优质）
        size_score = f_size(a["remain"]) * (rate / 100.0)
        # 新品准交率：无新品分母时给中性分 50，不惩罚
        new_score = o["new_rate"] if o["new_den"] > 0 else 50.0
        score = (rate * 0.35 + od_score * 0.25 + size_score * 0.20
                 + ld_score * 0.10 + new_score * 0.10)
        result.append({
            "short": s,
            "core": s in core,
            "score": round(score, 1),
            "rate": rate,
            "od": round(a["od"]),
            "cur": round(a["cur"]),
            "load": round(load_ratio * 100),
            "new_rate": new_score if o["new_den"] > 0 else None,
            "new_ok": o["new_ok"],
            "new_den": o["new_den"],
            "new_cur": round(a["new_cur"]),
            "new_spu_cnt": len(a["new_spus"]),
            "doc_cnt": len(a["docs"]),
            "size_score": round(size_score, 1),
            "remain": round(a["remain"]),
            "next": round(a["next"]),
            "recv_rows": o["rows"],
            "detail": {
                "rate": round(rate, 1), "od": round(a["od"]), "cur": round(a["cur"]),
                "load": round(load_ratio * 100), "new_rate": round(new_score, 1),
                "score_parts": [
                    {"label": "准交率", "value": round(rate, 1), "weight": 35, "contrib": round(rate * 0.35, 1)},
                    {"label": "逾期控制", "value": round(od_score, 1), "weight": 25, "contrib": round(od_score * 0.25, 1)},
                    {"label": "规模贡献", "value": round(size_score, 1), "weight": 20, "contrib": round(size_score * 0.20, 1)},
                    {"label": "产能余量", "value": round(ld_score, 1), "weight": 10, "contrib": round(ld_score * 0.10, 1)},
                    {"label": "新品准交", "value": round(new_score, 1), "weight": 10, "contrib": round(new_score * 0.10, 1)},
                ],
            },
        })

    result.sort(key=lambda x: (-x["core"], -x["score"]))
    for i, x in enumerate(result):
        x["rank"] = sum(1 for y in result if y["core"] == x["core"] and y["score"] > x["score"]) + 1

    payload = {
        "updated_at": k3.get("generated_at", ""),
        "asof_start": k3.get("asof_start", ""),
        "asof_end": k3.get("asof_end", ""),
        "source": k3.get("source", ""),
        "metric": "工作台口径 judge_std（同采购部工作台）",
        "formula": "准交率35% + 逾期控制25% + 规模贡献20% + 产能负荷10% + 新品准交10%",
        "load_note": "负荷率=当月在途÷(月产能×剩余天数比)，%d/%d天；负荷越低分越高（有余量能接单），满产0分" % (left_days, total_days),
        "overall": round(k3.get("overall", {}).get("rate", 0) * 100, 2),
        "rows": result,
    }
    d["supplier_score"] = payload
    with open(DATA, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, separators=(",", ":"))
    print("[score] 已写入 data.json supplier_score：%d 家（核心 %d / 普通 %d）" % (
        len(result), sum(1 for x in result if x["core"]), sum(1 for x in result if not x["core"])))
    print("[score] 准交率源：%s ~ %s，整体 %.1f%%" % (
        payload["asof_start"], payload["asof_end"], payload["overall"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
