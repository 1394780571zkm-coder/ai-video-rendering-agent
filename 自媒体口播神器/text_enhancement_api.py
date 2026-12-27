"""
文本增强API - 提供校对和润色功能
"""
from __future__ import annotations

import re
from typing import Any
from pydantic import BaseModel, Field


class ProofreadRequest(BaseModel):
    """校对请求"""
    text: str = Field(..., description="待校对的文本", min_length=1, max_length=100000)


class ProofreadSuggestion(BaseModel):
    """单个校对建议"""
    type: str = Field(..., description="问题类型：typo(错别字), grammar(语法), punctuation(标点), style(风格)")
    originalText: str = Field(..., description="原始文本")
    suggestedText: str = Field(..., description="建议文本")
    position: int = Field(..., description="问题在原文中的位置（字符索引）")
    reason: str = Field(..., description="修改理由")


class ProofreadResponse(BaseModel):
    """校对响应"""
    success: bool = True
    suggestions: list[ProofreadSuggestion] = Field(default_factory=list)
    totalIssues: int = 0
    message: str = ""


class PolishRequest(BaseModel):
    """润色请求"""
    text: str = Field(..., description="待润色的文本", min_length=1, max_length=100000)
    style: str = Field(default="professional", description="润色风格：professional(专业), casual(轻松), formal(正式)")


class PolishResponse(BaseModel):
    """润色响应"""
    success: bool = True
    polishedText: str = ""
    changes: list[dict[str, Any]] = Field(default_factory=list)
    message: str = ""


def proofread_text(text: str) -> ProofreadResponse:
    """
    校对文本，检测常见错误

    注意：这是一个基础实现，实际应用中应该集成专业的NLP模型或第三方服务
    """
    suggestions = []

    # 1. 检测常见错别字
    typo_map = {
        "的地得": {
            r"跑的很快": ("跑得很快", "动词后的状态用'得'"),
            r"慢慢的走": ("慢慢地走", "形容词后的方式用'地'"),
            r"我的家": ("我的家", "所属关系用'的'"),  # 正确示例
        },
        "常见错字": {
            "即将": ("即将", "正确"),
            "既将": ("即将", "'即将'表示马上要"),
            "其他": ("其他", "正确"),
            "其它": ("其他", "推荐使用'其他'"),
        }
    }

    # 检测错别字
    for i, (wrong, correct, reason) in [
        ("既将", "即将", "'即将'表示马上要发生的事情"),
        ("其它", "其他", "推荐使用'其他'而非'其它'"),
        ("做到", "做到", ""),  # 占位符，不会匹配
    ]:
        pos = text.find(wrong)
        if pos != -1:
            suggestions.append(ProofreadSuggestion(
                type="typo",
                originalText=wrong,
                suggestedText=correct,
                position=pos,
                reason=reason
            ))

    # 2. 检测标点符号问题
    # 检测连续多个句号
    for match in re.finditer(r'。{2,}', text):
        suggestions.append(ProofreadSuggestion(
            type="punctuation",
            originalText=match.group(),
            suggestedText="。",
            position=match.start(),
            reason="连续使用多个句号，应使用一个"
        ))

    # 检测句末缺少标点
    for match in re.finditer(r'[^。！？,.!?\n](\n|$)', text):
        if match.group(1):  # 确保不是空匹配
            suggestions.append(ProofreadSuggestion(
                type="punctuation",
                originalText=match.group()[0],
                suggestedText=match.group()[0] + "。",
                position=match.start(),
                reason="句末缺少标点符号"
            ))

    # 3. 检测空格使用问题
    # 中文之间不应该有空格（但数字、英文除外）
    for match in re.finditer(r'[一-鿿]\s+[一-鿿]', text):
        suggestions.append(ProofreadSuggestion(
            type="style",
            originalText=match.group(),
            suggestedText=match.group().replace(' ', ''),
            position=match.start(),
            reason="中文之间不需要空格"
        ))

    # 4. 检测重复字词
    for match in re.finditer(r'(.{2,})\1', text):
        repeated = match.group(1)
        # 排除一些可能合理的重复（如"哈哈"）
        if repeated not in ['哈哈', '呵呵', '嘿嘿', '嘻嘻']:
            suggestions.append(ProofreadSuggestion(
                type="style",
                originalText=match.group(),
                suggestedText=repeated,
                position=match.start(),
                reason=f"检测到重复：'{repeated}'"
            ))

    return ProofreadResponse(
        success=True,
        suggestions=suggestions,
        totalIssues=len(suggestions),
        message=f"检测到 {len(suggestions)} 处可能的问题" if suggestions else "未发现明显问题"
    )


def polish_text(text: str, style: str = "professional") -> PolishResponse:
    """
    润色文本，提升表达质量

    注意：这是一个基础实现，实际应用中应该集成专业的NLP模型或AI服务
    """
    polished = text
    changes = []

    # 根据风格应用不同的规则
    if style == "professional":
        # 专业风格：移除口语化表达
        replacements = {
            "很厉害": "卓越",
            "超级": "非常",
            "特别": "尤其",
            "挺好的": "良好",
            "有点": "稍微",
            "搞定": "完成",
            "牛逼": "出色",
            "碉堡": "优秀",
        }

        for old, new in replacements.items():
            if old in polished:
                polished = polished.replace(old, new)
                changes.append({
                    "type": "vocabulary",
                    "from": old,
                    "to": new,
                    "reason": "使用更专业的表达"
                })

    elif style == "casual":
        # 轻松风格：简化表达
        replacements = {
            "实施": "做",
            "进行": "做",
            "开展": "搞",
            "落实": "弄好",
        }

        for old, new in replacements.items():
            if old in polished:
                polished = polished.replace(old, new)
                changes.append({
                    "type": "simplification",
                    "from": old,
                    "to": new,
                    "reason": "使用更轻松的表达"
                })

    elif style == "formal":
        # 正式风格：增加正式用语
        replacements = {
            "很": "十分",
            "但是": "然而",
            "所以": "因此",
            "因为": "由于",
            "如果": "若",
        }

        for old, new in replacements.items():
            if old in polished:
                polished = polished.replace(old, new)
                changes.append({
                    "type": "formalization",
                    "from": old,
                    "to": new,
                    "reason": "使用更正式的表达"
                })

    # 通用改进
    # 1. 优化句子结构（示例）
    if "并且" in polished:
        polished = polished.replace("并且", "且")
        changes.append({
            "type": "structure",
            "from": "并且",
            "to": "且",
            "reason": "简化连接词"
        })

    # 2. 统一标点符号
    if "," in polished:
        polished = polished.replace(",", "，")
        changes.append({
            "type": "punctuation",
            "from": ",",
            "to": "，",
            "reason": "统一使用中文标点"
        })

    if "." in polished and "。" in polished:
        polished = polished.replace(".", "。")
        changes.append({
            "type": "punctuation",
            "from": ".",
            "to": "。",
            "reason": "统一使用中文标点"
        })

    return PolishResponse(
        success=True,
        polishedText=polished,
        changes=changes,
        message=f"已应用 {len(changes)} 处改进" if changes else "文本已很好，无需润色"
    )
