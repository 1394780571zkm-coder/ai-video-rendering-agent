import { PALETTES } from "./palette.mjs";

const VALID_MODES = [
  "frosted_workflow",
  "peel_and_decode",
  "kanban_and_sheets",
  "capsule_and_gate",
  "spotlight_and_bypass",
];

function clampEven(v, lo = 128, hi = 4096) {
  const n = Math.min(hi, Math.max(lo, Math.round(Number(v) || 1920)));
  return n % 2 === 0 ? n : n - 1;
}

/**
 * Normalize input JSON or raw text into a full deterministic scene plan
 * for 半透明画面风格 (supporting 5 distinct L2 modes + custom --scene-module).
 */
export function buildPlan(rawInput = {}) {
  const input = typeof rawInput === "string" ? { text: rawInput } : { ...rawInput };
  const width = clampEven(input.width ?? 1920);
  const height = clampEven(input.height ?? 1080);
  const duration = Math.max(6, Math.min(45, Number(input.duration) || 18));
  const palette = PALETTES[input.palette] ? input.palette : "mint_frosted_paper";
  const mode = VALID_MODES.includes(input.mode) ? input.mode : "frosted_workflow";
  const gridStyle = ["architectural_cross", "dot_matrix", "clean_hairline"].includes(input.gridStyle)
    ? input.gridStyle
    : "architectural_cross";

  return {
    title: input.title || "半透明分层原理演示",
    width,
    height,
    duration,
    fps: 30,
    palette,
    mode,
    gridStyle,
    watermark: input.watermark || "架构推演",
    watermarkAlt: input.watermarkAlt || "澄 清",
    // Mode 1: frosted_workflow
    workflow: {
      containerTitle: input.workflow?.containerTitle || "自动化闭环架构",
      feedbackLabel: input.workflow?.feedbackLabel || "进一步核验回溯",
      nodes: input.workflow?.nodes || [
        { index: "01", tag: "INPUT", icon: "radar", title: "捕捉信号", subtitle: "原始指标与异常特征", chips: ["实时接入", "去噪采样"] },
        { index: "02", tag: "ENGINE", icon: "chip", title: "并行调度", subtitle: "规则引擎与模型协同", chips: ["多路校验", "动态权重"] },
        { index: "03", tag: "EVIDENCE", icon: "database", title: "沉淀证据", subtitle: "结构化指标与待查项", chips: ["溯源索引", "缺口标记"] },
        { index: "04", tag: "ACTION", icon: "shield", title: "执行落盘", subtitle: "验证方案与安全发布", chips: ["灰度验证", "闭环审计"] },
      ],
      subNode: input.workflow?.subNode || {
        index: "SUB",
        tag: "ADAPTER",
        icon: "gear",
        title: "外部校验器",
        subtitle: "独立沙盒与实时探针",
        chips: ["隔离运行"],
      },
    },
    // Mode 2: peel_and_decode
    peel: {
      coreTitle: input.peel?.coreTitle || "封存",
      coreCode: input.peel?.coreCode || "CORE · LAYER 01",
      shellTitle: input.peel?.shellTitle || "壳",
      shellBadge: input.peel?.shellBadge || "bundle.pak",
      gateTitle: input.peel?.gateTitle || "解析网关",
      peeledPills: input.peel?.peeledPills || [
        { text: "命名", icon: "code" },
        { text: "结构", icon: "cube" },
        { text: "注释", icon: "eye" },
      ],
      windowTag: input.peel?.windowTag || "stream.verify",
      rawLines: input.peel?.rawLines || [
        "0x9A4F_88C1 :: PAYLOAD_SEALED_FRAME_0x0041FF",
        "ERR_MASK_77 :: 01101001 00110101 11001010 0101",
        "SEG_LOCKED  :: [REDACTED_BLOCK_7782A]",
        "0x00F4_DE10 :: CHUNK_VERIFY_PENDING_HASH_91B",
        "RAW_STREAM  :: 10110100 01001110 11100010 0011",
        "0x44A2_71C8 :: CIPHER_WRAP_BOUNDARY_STRICT",
        "OPAQUE_NODE :: [ENCRYPTED_DESCRIPTOR_04]",
        "DATA_BLK_08 :: 00111010 10010110 01100101 1010",
        "0x81C0_3F99 :: CHECKSUM_LAYER_AWAITING_SCAN",
        "TRACE_GATE  :: [FILTER_CHANNEL_LOCKED]",
      ],
      cleanLines: input.peel?.cleanLines || [
        "// 扫描剥离完成 · 清晰逻辑结构已还原",
        "class PipelineResolver {",
        "+  verifySource(payload) => extractCleanAst(payload)",
        "+  mapDependencies(nodes) => buildGraphIndex(nodes)",
        "   const metrics = collectRuntimeTelemetry(ctx);",
        "+  if (metrics.confidence >= 0.98) commitLayer();",
        "   return { status: 'VERIFIED', layers: 4 };",
        "}",
        "+ [OK] 100% 结构化语义还原 · 零失真校验通过",
        "// 持续实时监听增量变更流...",
      ],
    },
    // Mode 3: kanban_and_sheets
    kanban: {
      headline: input.kanban?.headline || "全链路协同看板",
      columns: input.kanban?.columns || [
        {
          index: "01",
          title: "维度分类",
          kind: "list",
          items: [
            { icon: "chip", label: "核心架构", value: 14 },
            { icon: "shield", label: "合规风控", value: 9 },
            { icon: "chart", label: "性能指标", value: 12 },
            { icon: "globe", label: "多端适配", value: 7 },
          ],
        },
        {
          index: "02",
          title: "节点状态",
          kind: "pills",
          items: [
            { label: "数据采集层", status: "已验证" },
            { label: "决策推理层", status: "运行中" },
            { label: "沙盒复核层", status: "已验证" },
            { label: "灰度发布层", status: "待签收" },
          ],
        },
        {
          index: "03",
          title: "排期进度",
          kind: "gantt",
          items: [
            { label: "需求建模", start: 0.04, len: 0.34 },
            { label: "联调压测", start: 0.28, len: 0.44 },
            { label: "安全审计", start: 0.52, len: 0.32 },
            { label: "正式交付", start: 0.74, len: 0.22 },
          ],
        },
      ],
      sheets: input.kanban?.sheets || [
        { docId: "SPEC-01", title: "接口协议与数据契约", highlight: "必须覆盖 14 类边界异常与降级策略", bullets: ["字段校验与空值兜底规范", "跨区延迟超时熔断阈值", "幂等键生成与去重窗口", "版本灰度兼容矩阵"] },
        { docId: "SPEC-02", title: "权限分级与审计留痕", highlight: "操作全链路需具备可回溯签名", bullets: ["角色最小权限划分清单", "敏感操作二次复核机制", "只读副本与写入隔离", "异常触发实时告警规则"] },
        { docId: "SPEC-03", title: "可视化布局与交互细则", highlight: "不同终端尺寸下保持信息层级统一", bullets: ["状态药丸色值与语义映射", "空态/加载态/报错态模板", "高密度列表虚拟滚动上限", "快捷操作与键盘导航约定"] },
        { docId: "SPEC-04", title: "压测指标与回滚预案", highlight: "P99 延迟超标时 30 秒内自动切流", bullets: ["峰值并发 10× 扩容演练", "数据库慢查询熔断红线", "核心配置快照一键回滚", "灾备演练验收签字单"] },
        { docId: "SPEC-05", title: "跨团队交接验收清单", highlight: "所有隐性共识必须落盘为显性条款", bullets: ["联调环境账号与密钥交接", "监控大盘告警值班表", "文档同步与变更通知机制", "上线后 72 小时观察指标"] },
      ],
      terminalTag: input.kanban?.terminalTag || "deploy.diff",
      terminalLines: input.kanban?.terminalLines || [
        "$ pipeline verify --strict --layers=all",
        "  [1/3] 校验 5 份规范契约 ............ PASS",
        "  [2/3] 检查界面层级与状态一致性 ..... PASS",
        "+ add: translucent_layer_cache (0.4ms)",
        "+ add: automated_rollback_guard (active)",
        "- del: manual_sync_bottleneck",
        "+ [DONE] 全链路规格已收敛 · 系统持续演进中",
      ],
    },
    // Mode 4: capsule_and_gate
    capsule: {
      url: input.capsule?.url || "open-platform.io / registry-live",
      footerNote: input.capsule?.footerNote || "统一开放入口 · 零门槛实时访问",
      medallions: input.capsule?.medallions || [
        { icon: "chip", label: "算力核", badge: "OPEN" },
        { icon: "database", label: "数据集", badge: "OPEN" },
        { icon: "code", label: "编译链", badge: "OPEN" },
        { icon: "cloud", label: "云沙盒", badge: "OPEN" },
        { icon: "shield", label: "安全舱", badge: "OPEN" },
      ],
      lockTitle: input.capsule?.lockTitle || "三重准入门控",
      keyLabels: input.capsule?.keyLabels || ["身份签名", "环境隔离", "配额校验"],
      diamondTop: input.capsule?.diamondTop || "请求总入口",
      diamondMid: input.capsule?.diamondMid || ["代理检测", "沙盒校验", "签名核验", "频控阈值"],
      diamondBottom: input.capsule?.diamondBottom || "放行并执行",
    },
    // Mode 5: spotlight_and_bypass
    spotlight: {
      consoleTitle: input.spotlight?.consoleTitle || "新一代交互工作台",
      consoleBadge: input.spotlight?.consoleBadge || "LIVE PROTOTYPE",
      placeholder: input.spotlight?.placeholder || "长按或快捷触发，直达核心处理管线...",
      subItems: input.spotlight?.subItems || ["极速直连模式", "智能上下文感知", "零跳转反馈"],
      actionText: input.spotlight?.actionText || "立即发送",
      secondaryAction: input.spotlight?.secondaryAction || "快捷触发",
      tooltips: input.spotlight?.tooltips || [
        { text: "快捷语音 / 信号入口", uv: [0.16, 0.24] },
        { text: "一键切换直连模式", uv: [0.69, 0.24] },
        { text: "松手立即提交结果", uv: [0.87, 0.24] },
      ],
      bridgeNodes: input.spotlight?.bridgeNodes || [
        { title: "应用端", tag: "SOURCE", icon: "cube" },
        { title: "中间层", tag: "RELAY", icon: "gear" },
        { title: "终端用户", tag: "TARGET", icon: "radar" },
      ],
      directBadge: input.spotlight?.directBadge || "端到端直连",
    },
    customData: input.customData || {},
  };
}
