# Codex 返回格式

Codex 只返回一个可由 `JSON.parse` 读取的 JSON 对象，不添加 Markdown 围栏、解释、文件路径或额外字段。

```json
{
  "schema_version": "2.0.0",
  "status": "ready",
  "source_text": "完整原文",
  "units": [
    {
      "unit_id": "U001",
      "index": 1,
      "title": "一个小话题的准确标题",
      "presentation_mode": "generated_animation",
      "source_span": {
        "start": 0,
        "end": 10,
        "text": "该单元对应的连续完整原文"
      },
      "unit_reason": "为什么这些内容必须留在同一个单元",
      "next_boundary_reason": "当前话题在这里结束，下一单元开始讨论什么"
    }
  ],
  "audit": {
    "coverage_pass": true,
    "order_pass": true,
    "one_topic_per_unit_pass": true,
    "no_length_based_split_pass": true,
    "overall_pass": true,
    "notes": []
  }
}
```

## 字段约束

- `schema_version` 固定为 `2.0.0`。
- `status` 只能是 `ready`、`needs_review` 或 `unsegmentable`。可以可靠拆分时使用 `ready`。
- `source_text` 必须逐字返回完整原文；本地程序会用上传文件重新校准它。
- `unit_id` 从 `U001` 开始连续递增；`index` 从 `1` 开始连续递增。
- `title` 用一句短标题概括当前单元的小话题、问题或操作目标。
- `presentation_mode` 只能是 `generated_animation` 或 `required_real_footage`。
- `source_span.text` 必须逐字复制一段连续原文。`start` 和 `end` 可先填整数占位值，本地程序会按顺序找到准确位置。
- `unit_reason` 说明为什么内部内容仍在回答同一问题、完成同一操作，或服务于同一结论。
- `next_boundary_reason` 说明下一单元为何开启新话题、问题、目标或角度；最后一个单元写明文稿结束。

## 审核约束

- `coverage_pass`：全部非空白原文均被覆盖，没有漏字或重复。
- `order_pass`：所有单元与原文顺序一致。
- `one_topic_per_unit_pass`：每个单元只围绕一个已经聊完整的小话题、问题或操作目标。
- `no_length_based_split_pass`：没有因为字数、句数、步骤数或换行拆分。
- `overall_pass`：以上四项全部为 `true` 时才为 `true`。
- 通过时 `notes` 使用空数组；失败时只写具体原因。

未来如果在其他第一步 Markdown 中增加新的审核思想，可以直接在 `audit` 中增加语义清楚的 `*_pass` 布尔字段，并在那些规则文档里解释它。程序不写死审核项数量，也不会因为新增、删除某个自定义审核字段而报错；它只固定要求最终的 `overall_pass` 和 `notes`，并独立完成原文逐字覆盖、顺序和路径安全检查。

`units` 保持上述最小字段；`audit` 可以随规则演进增加审核字段。第一步不返回动画镜头、Beats、视觉合同、素材方案或实现提示。
