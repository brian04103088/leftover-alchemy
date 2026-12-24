"""Constrained planning for optional self-hosted Ollama.

The matcher, chef and reviewer each receive a fresh conversation and a small
decision space. Only validated catalogue choices can cross a role boundary.
Portions, time, nutrition, instructions and safety checks remain local.
"""

from dataclasses import dataclass
import json


@dataclass(frozen=True)
class Plan:
    style: str
    focus: str
    source: str = "本機食譜庫"
    agents: tuple[str, ...] = ()
    fallback: str = ""


def _choose(ask, instructions, context, **choices):
    """Reject unknown names, instructions hidden in extra fields and malformed replies."""
    properties = {
        key: {"type": "string", "enum": values} for key, values in choices.items()
    }
    schema = {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }
    prompt = (
        instructions + "只能從允許的選項中選擇，不能新增食材。僅回傳指定的 JSON 物件。\n"
        + json.dumps({"已知條件": context, "允許選項": choices}, ensure_ascii=False)
    )
    response = ask(prompt, schema)
    if (not isinstance(response, dict) or response.keys() != choices.keys()
            or any(response[key] not in allowed for key, allowed in choices.items())):
        raise ValueError("模型未依指定選項回覆")
    return response


def _collaborate(ask, context, styles, focuses, source="Ollama 協作配餐"):
    """A negative review can send one constrained revision back to the chef."""
    match = _choose(
        ask, "你負責食材搭配。依可用份量與用餐偏好挑出料理主角，若選項為空字串則留白。",
        context, focus=focuses,
    )
    proposal = _choose(
        ask, "你負責料理規劃。依搭配結果、時間與偏好選出烹調方式。",
        {**context, "搭配結果": match}, style=styles,
    )
    for attempt in range(2):
        alternatives = [value for value in styles if value != proposal["style"]]
        decisions = ["採用", "退回食譜庫"]
        if alternatives and attempt == 0:
            decisions.extend(["改用更合適的烹調方式", "縮短烹調時間"])
        review = _choose(
            ask, "你負責配餐複核。獨立檢查食材搭配、預估時間與偏好。合適時採用，否則提出修正或退回。",
            {**context, "料理草案": {**match, **proposal}}, decision=decisions,
        )
        decision = review["decision"]
        if decision == "採用":
            return Plan(proposal["style"], match["focus"], source,
                        ("食材搭配", "料理規劃", "配餐複核"))
        if decision == "退回食譜庫":
            break
        if decision == "縮短烹調時間":
            times = context["預估分鐘"]
            alternatives = [style for style in alternatives if times[style] < times[proposal["style"]]]
            if not alternatives:
                break
        proposal = _choose(
            ask, "你負責料理規劃。依據複核意見重新選擇做法，保留原本的食材。",
            {**context, "搭配結果": match, "原做法": proposal, "複核意見": decision},
            style=alternatives,
        )
    raise ValueError("模型未能確認配餐方案")


def select_plan(mode, ask, context, styles, focuses):
    if mode not in {"ollama", "gemini", "qwen"}:
        return Plan(styles[0], focuses[0])
    try:
        if mode == "qwen":
            return _collaborate(ask, context, styles, focuses, "本機 AI 協作配餐")
        if mode == "ollama":
            return _collaborate(ask, context, styles, focuses)
        choice = _choose(
            ask, "請依照現有食材與用餐偏好，為台灣家常料理選烹調手法及主角食材。",
            context, style=styles, focus=focuses,
        )
        return Plan(choice["style"], choice["focus"], "Gemini 配餐")
    except (RuntimeError, ValueError):
        return Plan(styles[0], focuses[0], fallback="模型未能確認配餐，已改用本機食譜。")
