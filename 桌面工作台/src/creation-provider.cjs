// The creation workspace can use a different API without reconfiguring an active edit.
const { CodexAppServer } = require("./codex-app-server.cjs");
const { buildCodexLaunchOptions } = require("./ai-provider-config.cjs");
const ids = ["codex", "antigravity", "minimax", "magpie", "custom"];

function creationProviders(shared, providerConfigFilePath, makeServer = options => new CodexAppServer(options)) {
  function connect(id) {
    const config = shared.getProviderConfig();
    if (!ids.includes(id)) throw Error("请选择有效的模型接口");
    const codex = config.llmProvider === id ? shared : makeServer({
      providerConfig: { ...config, llmProvider: id }, providerConfigFilePath,
    });
    return { codex, release() { if (codex !== shared) codex.dispose(); } };
  }
  async function catalog(id, refresh) {
    const config = shared.getProviderConfig();
    const providers = ids.map(llmProvider => {
      const { providerLabel, readyError } = buildCodexLaunchOptions({ ...config, llmProvider });
      return { id: llmProvider, name: providerLabel, error: readyError };
    });
    const selected = providers.find(item => item.id === id);
    if (!selected) throw Error("未知的模型接口");
    const result = { providers, models: [], error: selected.error };
    if (result.error) return result;
    const connection = connect(id);
    try {
      result.models = await connection.codex.listModels({ refresh: Boolean(refresh) });
    } catch (e) { result.error = e.message; }
    finally { connection.release(); }
    return result;
  }
  async function open(config) {
    const connection = connect(config.llmProvider);
    try {
      const selected = await connection.codex.resolveRunConfig(config);
      if (selected.modelId !== config.modelId ||
          (config.reasoningEffort && config.reasoningEffort !== selected.reasoningEffort) ||
          (config.serviceTier && config.serviceTier !== "standard" && config.serviceTier !== selected.serviceTier))
        throw Error("接口的模型或推理档位已变化，请刷新后重新选择");
      return { ...connection, selected: { llmProvider: config.llmProvider, modelId: selected.modelId,
        reasoningEffort: selected.reasoningEffort, serviceTier: selected.serviceTier || "standard" } };
    } catch (e) { connection.release(); throw e; }
  }
  return { catalog, open };
}
module.exports = { creationProviders };
