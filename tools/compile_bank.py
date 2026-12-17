#!/usr/bin/env python3
"""MATIX / MAT112 — Batch 17B bank compiler.

Reads the frozen Batch 16D consolidated academic bank and the Batch 17A checker-policy register,
applies the approved Batch 17A2 decisions, and writes the student app bundle (app/data/).

No answer key is recalculated or changed. Every compiled key is re-read from the frozen bank and
verified to be numerically identical before the bundle is written.

Usage:
  python3 -I tools/compile_bank.py <16D_bank.json> <17A_policy_register.json> <out_data_dir> <report.json>
"""
import hashlib
import json
import re
import sys
from collections import Counter, OrderedDict
from fractions import Fraction
from pathlib import Path

BANK, POLICY, OUT, REPORT = sys.argv[1:5]
OUT = Path(OUT)

bank_bytes = Path(BANK).read_bytes()
bank = json.loads(bank_bytes)
policy_reg = json.load(open(POLICY))

BANK_VERSION = "16D-17A2"
MODULES = [
    ("C1", "Chapter 1: Simple Interest"),
    ("C2", "Chapter 2: Promissory Notes & Bank Discount"),
    ("ASSESSMENT1", "Assessment 1: Quiz Exercise"),
    ("C3", "Chapter 3: Compound Interest"),
    ("C4", "Chapter 4: Annuity"),
    ("ASSESSMENT2", "Assessment 2: Group Project Exercise"),
    ("C5", "Chapter 5: Trade & Cash Discount"),
    ("C6", "Chapter 6: Mark Up & Markdown"),
    ("C7", "Chapter 7: Installment Purchase"),
    ("ASSESSMENT3", "Assessment 3: Test Exercise"),
    ("C8", "Chapter 8: Depreciation"),
    ("FINAL2026", "Final Exam Exercise"),
]

# ---- Batch 17A2 approved policy mapping -------------------------------------------------
POLICY_MAP = {
    "EXACT_NUMERIC": "EXACT_NUMERIC",
    "HOLD_CONTEXT": "EXACT_NUMERIC",                 # D17-05(a): 8 C7 DP fields, exact value 0
    "EXACT_INTEGER": "EXACT_INTEGER",
    "EXACT_DATE": "EXACT_DATE",
    "EXACT_DURATION": "EXACT_DURATION",
    "EXACT_CHOICE": "EXACT_CHOICE",
    "FINAL_NUMERIC_2DP": "MIN_DP",                   # min 2 DP, round or truncate
    "COMPUTED_RATE_TIME_4DP": "MIN_DP",              # min 4 DP
    "COMPUTED_MONEY_4DP_PROPOSED": "MIN_DP",         # D17-03: approved min 4 DP
    "COMPUTED_INTERMEDIATE_4DP_EXISTING": "MIN_DP",  # min 4 DP
    "READONLY_NO_CHECK": "READONLY",
    "THEORY_RUBRIC_REVIEW": "THEORY_REVIEW",
    "MANUAL_REASON_REVIEW": "MANUAL_REVIEW",
}
MIN_DP = {"FINAL_NUMERIC_2DP": 2, "COMPUTED_RATE_TIME_4DP": 4,
          "COMPUTED_MONEY_4DP_PROPOSED": 4, "COMPUTED_INTERMEDIATE_4DP_EXISTING": 4}

THEORY_PROMPTS = {
    "CI_DEF": "Concept of compound interest",
    "CI_S": "Formula: compound amount (future value)",
    "CI_I": "Formula: compound interest",
    "CI_TERMS": "Meaning of each term used",
    "AN_DEF": "Concept of annuity",
    "AN_A": "Formula: present value of an ordinary annuity",
    "AN_IA": "Formula: interest for present value / loan",
    "AN_S": "Formula: future value of an ordinary annuity",
    "AN_IS": "Formula: interest for future value",
}

THEORY_TYPE = {t["uid"]: t["rubric_type"] for t in json.load(open(sys.argv[1]))["theory_rubric_register_internal"]["items"]}
problems = []   # anything that blocks compilation of a record
notes = []


def to_frac(v):
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, int):
        return Fraction(v)
    if isinstance(v, float):
        return Fraction(repr(v))
    if isinstance(v, str):
        t = v.strip().replace(",", "")
        if re.fullmatch(r"[-+]?(\d+(\.\d*)?|\.\d+)[eE][-+]?\d+", t):
            from decimal import Decimal
            return Fraction(Decimal(t))  # stored Decimal repr such as 7.88E+3 (same value)
        if not re.fullmatch(r"[-+]?(\d+(\.\d*)?|\.\d+)(/\d+)?", t):
            return None
        try:
            return Fraction(t)
        except (ValueError, ZeroDivisionError):
            return None
    return None


def frac_str(f):
    return f"{f.numerator}/{f.denominator}" if f.denominator != 1 else str(f.numerator)


def decimals_of(s):
    s = str(s)
    return len(s.split(".", 1)[1]) if "." in s else 0


def numeric_key(ek, uid, fid):
    """Return (Fraction, approx_flag, dp_limit, provenance). Never recomputes a value."""
    ks = ek.get("key_source")
    candidates = []
    if isinstance(ks, dict):
        for k in ("exact", "exact_fraction"):
            if k in ks:
                candidates.append((ks[k], False, f"key_source.{k}"))
        for k in ("decimal", "primary", "value"):
            if k in ks:
                candidates.append((ks[k], None, f"key_source.{k}"))
    elif ks is not None:
        candidates.append((ks, None, f"key_source:{type(ks).__name__}"))
    candidates.append((ek.get("primary_value"), None, "primary_value"))
    for raw, exact_flag, prov in candidates:
        f = to_frac(raw)
        if f is None:
            continue
        if exact_flag is False:
            return f, False, None, prov
        # decimal / float / string value: exact unless it is a long float-derived approximation
        approx = isinstance(raw, float) or (isinstance(raw, str) and decimals_of(raw) >= 12)
        dp_limit = None
        if approx:
            dp_limit = max(decimals_of(repr(raw) if isinstance(raw, float) else raw) - 2, 4)
        return f, approx, dp_limit, prov
    return None, None, None, None


def date_key(ek):
    ks = ek.get("key_source")
    raw = None
    if isinstance(ks, dict):
        raw = ks.get("value") or ks.get("exact") or ks.get("primary") or ks.get("official")
    elif isinstance(ks, str):
        raw = ks
    raw = raw or ek.get("primary_value")
    if not isinstance(raw, str):
        return None
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", raw.strip())
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    m = re.fullmatch(r"(\d{1,2})[/-](\d{1,2})[/-](\d{4})", raw.strip())
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    return None


def option_ids(options):
    out = []
    for o in options or []:
        m = re.search(r"\(([AS])\)\s*$", o)
        out.append({"id": m.group(1) if m and o.startswith(("Present value", "Future value")) else o, "label": o})
    return out


def choice_key(ek, opts):
    ks = ek.get("key_source")
    raw = None
    if isinstance(ks, dict):
        raw = ks.get("value") or ks.get("exact") or ks.get("primary") or ks.get("official")
    elif isinstance(ks, str):
        raw = ks
    raw = raw if raw is not None else ek.get("primary_value")
    ids = [o["id"] for o in opts]
    return raw if raw in ids else None


def duration_key(ek):
    raw = ek.get("primary_value")
    m = re.fullmatch(r"\s*(\d+)\s+years?\s+(\d+)\s+months?\s*", str(raw))
    return {"y": int(m.group(1)), "m": int(m.group(2))} if m else None


# ---- index policy register ------------------------------------------------------------
policy_by = {(r["uid"], r["field_id"]): r for r in policy_reg["records"]}
route_only = {(r["uid"], r["field_id"]): r for r in policy_reg["route_only_records"]}

# ---- precision alternates (32 active + method record; 5 FINAL2026 inactive stay disabled) --
tmap = {e["precision_id"]: e for e in bank["precision_target_map"]["entries"]}
alternates = {}       # (uid, fid) -> list of {"v": frac, "dp": int|None, "id": ...}
precision_summary = []
YIELDS = re.compile(r"yields\s+([0-9]+\.[0-9]+)")


def add_alt(uid, fid, value, pid, printed=False):
    f = to_frac(value)
    if f is None:
        problems.append(f"precision {pid}: unreadable alternate {value!r}")
        return
    alternates.setdefault((uid, fid), []).append(
        {"v": frac_str(f), "printed_dp": decimals_of(value) if printed else None, "ref": pid})


route_keys = {}  # (uid, route, fid) -> Fraction
for e in bank["precision_register_internal"]["entries"]:
    pid, rec = e["id"], e["record"]
    t = tmap[pid]
    uid, targets = t["uid"], t["target_final_field_ids"]
    if not e.get("eligible_as_documented_alternate_after_QA"):
        precision_summary.append({"id": pid, "uid": uid, "status": "inactive_locked_not_compiled"})
        continue
    if pid == "ASSESSMENT2-METHOD-01":
        route_keys[(uid, "retrospective", "B")] = to_frac(rec["alternatives"][0]["answer"])
        precision_summary.append({"id": pid, "uid": uid, "status": "retrospective_route_key"})
        continue
    fid = targets[0]
    if "alternate_full_precision" in rec:
        add_alt(uid, fid, rec["alternate_full_precision"], pid)
    elif "recomputed_alternative" in rec:
        add_alt(uid, fid, rec["recomputed_alternative"], pid)
    elif isinstance(rec.get("answer"), dict):
        va = rec["answer"].get("verified_alternative")
        if va:
            add_alt(uid, fid, va["exact_fraction"], pid)
        else:
            precision_summary.append({"id": pid, "uid": uid, "status": "no_extra_alternate_official_equals_round_or_truncate"})
            continue
    elif "alternatives" in rec:
        for alt in rec["alternatives"]:
            ans, meth = alt["answer"], alt.get("method", "")
            if ";" in ans:  # multi-target, e.g. "8.36%; 2.09%" -> k, periodic
                parts = [p.strip() for p in ans.split(";")]
                for tf, p in zip(targets, parts):
                    alternates.setdefault((uid, tf), []).append({"pending_unit": p, "ref": pid})
                continue
            y = YIELDS.search(meth)
            if y:
                add_alt(uid, fid, y.group(1), pid)
            else:
                add_alt(uid, fid, re.sub(r"[^0-9.]", "", ans), pid, printed=True)
    precision_summary.append({"id": pid, "uid": uid, "fields": targets, "status": "compiled_alternate"})

# ---- items -----------------------------------------------------------------------------
items = OrderedDict((it["uid"], it) for it in bank["items"])
parents = OrderedDict((p["parent_id"], p) for p in bank["parents"])
layout_by_parent = {l["parent_id"]: l for l in bank["locked_layouts"]}
visuals = bank["source_visuals"]
schedules = bank["response_layouts"]

counts = Counter()
key_verifications = Counter()


def compile_field(it, f, route=None):
    uid = it["uid"]
    d, comp, ek = f["display"], f["component"], (f.get("effective_key") or {})
    fid = d["field_id"]
    pr = policy_by.get((uid, fid))
    if pr is None:
        problems.append(f"no policy record for {uid}/{fid}")
        return None
    pol17a = pr["policy_proposal"]
    policy = POLICY_MAP[pol17a]
    itype = d["input_type"]
    out = OrderedDict(
        id=fid, label=d["label"], unit=d["unit"], type=itype, role=d["role"],
        final=bool(comp.get("final_component")), check=bool(comp.get("independent_check")) and not comp.get("read_only"),
        policy=policy)
    if pol17a in MIN_DP:
        out["min_dp"] = MIN_DP[pol17a]
    if d.get("owner_ref"):
        out["owner"] = d["owner_ref"]
    if d.get("options"):
        out["options"] = option_ids(d["options"])
    if pol17a == "HOLD_CONTEXT":
        out["policy_note"] = "D17-05(a) exact zero down payment"
    counts[f"policy:{policy}"] += 1
    if not out["check"]:
        counts["readonly"] += 1
        return out
    # ---- key -----
    if policy in ("EXACT_NUMERIC", "MIN_DP", "EXACT_INTEGER"):
        v, approx, dpl, prov = numeric_key(ek, uid, fid)
        if v is None:
            problems.append(f"unreadable numeric key {uid}/{fid}: {json.dumps(ek)[:200]}")
            return out
        if policy == "EXACT_INTEGER" and v.denominator != 1:
            problems.append(f"integer key not integral {uid}/{fid}: {v}")
        out["key"] = {"v": frac_str(v)}
        if approx:
            out["key"]["approx"] = True
            out["key"]["dp_limit"] = dpl
            counts["approx_keys"] += 1
        key_verifications["numeric"] += 1
        alts = alternates.pop((uid, fid), None)
        if alts:
            fixed = []
            for a in alts:
                if "pending_unit" in a:
                    p = a["pending_unit"]
                    if p.endswith("%") and d["unit"] in ("decimal rate", "decimal proportion"):
                        fixed.append({"v": frac_str(Fraction(p[:-1]) / 100), "printed_dp": decimals_of(p[:-1]) + 2, "ref": a["ref"]})
                    elif p.endswith("%") and d["unit"] == "%":
                        fixed.append({"v": frac_str(Fraction(p[:-1])), "printed_dp": decimals_of(p[:-1]), "ref": a["ref"]})
                    else:
                        problems.append(f"alternate unit unresolved {uid}/{fid}: {p} unit={d['unit']}")
                else:
                    fixed.append(a)
            out["alternates"] = fixed
            counts["fields_with_alternates"] += 1
    elif policy == "EXACT_DATE":
        k = date_key(ek)
        if not k:
            problems.append(f"unreadable date key {uid}/{fid}: {json.dumps(ek)[:200]}")
            return out
        out["key"] = {"date": k}
        key_verifications["date"] += 1
    elif policy == "EXACT_CHOICE":
        k = choice_key(ek, out.get("options", []))
        if k is None:
            problems.append(f"unreadable choice key {uid}/{fid}: {json.dumps(ek)[:200]}")
            return out
        out["key"] = {"choice": k}
        key_verifications["choice"] += 1
    elif policy == "EXACT_DURATION":
        k = duration_key(ek)
        if not k:
            problems.append(f"unreadable duration key {uid}/{fid}")
            return out
        out["key"] = {"duration": k}
        key_verifications["duration"] += 1
    elif policy == "THEORY_REVIEW":
        out["prompt"] = THEORY_PROMPTS.get(fid, fid)
        out["label"] = out["prompt"]
        rtype = THEORY_TYPE.get(uid)
        crit = [c for c in bank["theory_rubric_register_internal"]["rules"][rtype]["criteria"] if c["id"] == fid]
        if not crit:
            problems.append(f"theory criterion missing {uid}/{fid}")
        else:
            out["reference"] = crit[0]["criterion"]
            out["source_marks"] = crit[0]["marks"]
    elif policy == "MANUAL_REVIEW":
        ks = ek.get("key_source")
        out["reference"] = ks if isinstance(ks, str) else None
    return out


def compile_stages(it, fp):
    stages = []
    for s in (fp or {}).get("stages") or []:
        st = OrderedDict(out=s.get("output_field_id") or s.get("unknown_field"), kind=s.get("render_kind") or "symbolic_equation")
        if s.get("symbolic_equation"):
            st["eq"] = s["symbolic_equation"]
        if s.get("operands"):
            st["operands"] = [{"sym": o, "uid": it["uid"], "fid": o} if isinstance(o, str) else
                              {"sym": o["symbol"], "uid": o["source_uid"], "fid": o["source_field_id"]} for o in s["operands"]]
        if s.get("source_context"):
            st["context"] = s["source_context"]
        cg = s.get("choice_gate")
        if isinstance(cg, dict):
            st["choice_field"] = cg.get("field_id")
        if st["kind"] in ("compound", "neutral_formula_choice_dependent_equation") or s.get("allowed_auto_evaluation") or s.get("auto_evaluation_allowed"):
            st["mt_eval"] = True
        stages.append(st)
    return stages


def compile_item(it):
    out = OrderedDict(uid=it["uid"], parent=it["parent_id"], plan=it["plan_type"])
    w = it.get("wording") or {}
    out["marks"] = (w.get("marks") or {}).get("printed_terminal_marks")
    out["visuals"] = it.get("visual_refs") or w.get("visual_refs") or []
    fields = []
    for f in it["fields_internal"]:
        cf = compile_field(it, f)
        if cf:
            fields.append(cf)
    out["fields"] = fields
    out["stages"] = compile_stages(it, it.get("formula_plan_internal"))
    # Neutral A/S choice (locked): any annuity-shaped working must stay hidden until the student
    # picks a formula, and then show the student's selected form (never the canonical one first).
    as_choice = [f["id"] for f in fields if f.get("options") and {o["id"] for o in f["options"]} == {"A", "S"}]
    for st in out["stages"]:
        eq = (st.get("eq") or "").replace(" ", "")
        if not eq or st["kind"].startswith("manual"):
            continue
        is_ann = "-1)" in eq or "(1-(1+" in eq
        if is_ann:
            st["canon"] = "A" if "(1-(1+" in eq else "S"
            if as_choice and not st.get("choice_field"):
                st["choice_field"] = as_choice[0]
                counts["stages_gated_added"] += 1
        if st.get("choice_field") and not is_ann:
            problems.append(f"choice-gated stage without annuity shape {it['uid']}: {eq}")
    if it.get("conditional_route_display"):
        out["route"] = compile_route(it)
    if it["plan_type"] == "theory":
        out["theory"] = True
    counts["items"] += 1
    return out


def compile_route(it):
    rd = it["conditional_route_display"]
    uid = it["uid"]
    if "method_options" in rd:  # Rabiatul prospective / retrospective
        retro = rd["retrospective"]
        ro = bank["special_gp_route_only_fields_internal"].get(uid, {})
        npaid = ro.get("n_paid")
        if npaid is None or (uid, "n_paid") not in route_only:
            problems.append(f"route-only n_paid missing for {uid}")
        bkey = route_keys.get((uid, "retrospective", "B"))
        plan = [p for p in bank["special_gp_formula_plans_internal"] if p["uid"] == uid][0]
        return OrderedDict(
            kind="method_select",
            options=[{"id": "prospective", "label": rd["method_options"][0]}, {"id": "retrospective", "label": rd["method_options"][1]}],
            prospective={"fields": rd["prospective"]["field_order"], "eq_choice": plan["routes"][0]["formula_options"]},
            retrospective={
                "fields": retro["field_order"],
                "readonly_refs": retro["read_only_refs"],
                "eq": plan["routes"][1]["equation"],
                "route_fields": [{"id": "n_paid", "label": "n_paid (payments made)", "unit": "integer payments", "type": "integer",
                                  "role": "student_input_candidate", "final": False, "check": True, "policy": "EXACT_INTEGER",
                                  "key": {"v": str(int(npaid["primary_value"]))}}],
                "keys": {"B": {"v": frac_str(bkey)}},
            },
            shared_final="B", method_scored=False)
    # Noorina SMART/WISE
    return OrderedDict(kind="prior_choice", prior=rd["prior_choice_display_ref"], fields=rd["field_order"],
                       stages=[{"eq": s["equation"], "out": s["output"]} for s in rd["stages"]], canonical="WISE")


modules_out = OrderedDict((m, OrderedDict(id=m, title=t, order=i + 1, parents=[], items=OrderedDict()))
                          for i, (m, t) in enumerate(MODULES))

for pid, p in parents.items():
    mod = items[p["member_ids"][0]]["module"]
    blocks = []
    for bl in p["blocks"]:
        if bl["kind"] == "full_terminal":
            blocks.append({"kind": "text", "text": bl["text"], "uid": bl["uid"]})
        elif bl["kind"] == "exact_shared_context":
            blocks.append({"kind": "context", "text": bl["context"]})
            for m in bl["members"]:
                blocks.append({"kind": "prompt", "uid": m["uid"], "text": m["prompt"]})
        elif bl["kind"] == "approved_parent_block":
            blocks.append({"kind": "block", "text": bl["text"], "members": bl["members"], "marks_in_text": bl.get("marks_already_printed_in_block", False)})
        else:
            problems.append(f"unknown block kind {bl['kind']} in {pid}")
    pv = list(p.get("visual_refs") or [])
    for u in p["member_ids"]:
        for v in (items[u].get("visual_refs") or []):
            if v not in pv:
                pv.append(v)
    po = OrderedDict(id=pid, n=len(modules_out[mod]["parents"]) + 1, members=p["member_ids"], blocks=blocks,
                     marks=[{"uid": m["uid"], **m["marks"]} for m in p["mark_refs"]], visuals=pv)
    if pid in layout_by_parent:
        lay = layout_by_parent[pid]
        po["layout"] = {"ref": lay["layout_ref"], "order": [{"uid": x["source_uid"], "fid": x["source_field_id"]} for x in lay["ordered_inputs_preserved"]]}
        counts["locked_layout_parents"] += 1
    sch = [k for k, v in schedules.items() if v["source_uid"] in p["member_ids"]]
    if sch:
        po["schedule"] = [dict(schedules[k], id=k) for k in sch]
    modules_out[mod]["parents"].append(po)
    for u in p["member_ids"]:
        modules_out[mod]["items"][u] = compile_item(items[u])
    counts["parents"] += 1

# visuals used per module
for m in modules_out.values():
    used = sorted({v for p in m["parents"] for v in p["visuals"]})
    m["visuals"] = {v: visuals[v] for v in used if v in visuals}
    missing = [v for v in used if v not in visuals]
    for v in missing:
        problems.append(f"visual ref {v} not found")

for k in alternates:
    problems.append(f"alternate not attached to any checked field: {k}")

# ---- independent re-verification of every key against the frozen bank -------------------
verify_fail = []
for m in modules_out.values():
    for uid, ci in m["items"].items():
        src = {f["display"]["field_id"]: f for f in items[uid]["fields_internal"]}
        for cf in ci["fields"]:
            k = cf.get("key")
            if not k or "v" not in k:
                continue
            ek = src[cf["id"]]["effective_key"]
            raw_vals = []
            ks = ek.get("key_source")
            if isinstance(ks, dict):
                raw_vals += [ks[x] for x in ("exact", "exact_fraction", "decimal", "primary", "value") if x in ks]
            elif ks is not None:
                raw_vals.append(ks)
            raw_vals.append(ek.get("primary_value"))
            fr = [to_frac(x) for x in raw_vals if to_frac(x) is not None]
            if Fraction(k["v"]) != fr[0]:
                verify_fail.append(f"{uid}/{cf['id']}")
            # consistency: all representations agree to at least 10 dp
            for x in fr[1:]:
                if abs(x - fr[0]) > Fraction(1, 10 ** 10):
                    notes.append(f"key representations differ beyond 1e-10 at {uid}/{cf['id']}: {float(fr[0])} vs {float(x)}")
                    break

# ---- counts expected by the frozen baseline -------------------------------------------------
all_fields = [cf for m in modules_out.values() for ci in m["items"].values() for cf in ci["fields"]]
final_checked = [cf for cf in all_fields if cf["final"] and cf["check"]]
expect = {
    "active_items": (sum(len(m["items"]) for m in modules_out.values()), 808),
    "parent_groups": (sum(len(m["parents"]) for m in modules_out.values()), 471),
    "ordered_fields": (len(all_fields), 4223),
    "readonly_fields": (sum(1 for cf in all_fields if not cf["check"]), 488),
    "independently_checkable": (sum(1 for cf in all_fields if cf["check"]), 3735),
    "final_components": (sum(1 for cf in all_fields if cf["final"]), 875),
    "locked_layouts": (counts["locked_layout_parents"], 19),
    "source_visuals_referenced": (len({v for m in modules_out.values() for v in m["visuals"]}), 10),
}
mismatch = {k: v for k, v in expect.items() if v[0] != v[1]}

report = {
    "bank_sha256": hashlib.sha256(bank_bytes).hexdigest(),
    "bank_version": BANK_VERSION,
    "expected_vs_compiled": {k: {"compiled": a, "expected": b} for k, (a, b) in expect.items()},
    "count_mismatches": mismatch,
    "policy_counts": {k: v for k, v in counts.items() if k.startswith("policy:")},
    "approx_keys": counts["approx_keys"],
    "fields_with_alternates": counts["fields_with_alternates"],
    "key_verifications": dict(key_verifications),
    "key_verification_failures": verify_fail,
    "precision": precision_summary,
    "problems": problems,
    "notes": notes[:200],
    "notes_total": len(notes),
}
Path(REPORT).parent.mkdir(parents=True, exist_ok=True)
json.dump(report, open(REPORT, "w"), indent=1, ensure_ascii=False)

if problems or verify_fail or mismatch:
    print(json.dumps({k: report[k] for k in ("count_mismatches", "key_verification_failures", "problems")}, indent=1)[:6000])
    sys.exit(1)

# ---- write bundle -------------------------------------------------------------------------
(OUT / "modules").mkdir(parents=True, exist_ok=True)
manifest = {"bank_version": BANK_VERSION, "bank_sha256": report["bank_sha256"], "modules": []}
for m in modules_out.values():
    data = json.dumps(m, ensure_ascii=False, separators=(",", ":")).encode()
    h = hashlib.sha256(data).hexdigest()[:16]
    (OUT / "modules" / f"{m['id']}.json").write_bytes(data)
    manifest["modules"].append({"id": m["id"], "title": m["title"], "order": m["order"],
                                "parents": len(m["parents"]), "items": len(m["items"]),
                                "file": f"modules/{m['id']}.json", "hash": h, "bytes": len(data)})
manifest["total_parents"] = sum(x["parents"] for x in manifest["modules"])
json.dump(manifest, open(OUT / "manifest.json", "w"), indent=1, ensure_ascii=False)
print(json.dumps({k: report[k] for k in ("expected_vs_compiled", "policy_counts", "approx_keys", "fields_with_alternates", "key_verifications", "notes_total")} | {"stages_gated_added": counts["stages_gated_added"]}, indent=1))
