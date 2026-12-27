export const PROVIDER_BINDING_VERSION = 1;
export const CODEX_IMAGE_PROVIDER = "codex-sdk";
export const IMAGE2_PROVIDER = "image2-api";

export function resolveConnectionMode(saved = {}) {
  if (saved.connectionMode === "api" || saved.connectionMode === "codex") {
    return saved.connectionMode;
  }
  if (saved.imageProvider === IMAGE2_PROVIDER) return "api";
  if (saved.imageProvider === CODEX_IMAGE_PROVIDER) return "codex";

  // Older hybrid builds could save DeepSeek and the Image2 key without saving
  // connectionMode. Only that recognizable hybrid state is migrated; unrelated
  // legacy API configurations keep their original Image2 behavior.
  return saved.textProvider === "deepseek" ? "codex" : "api";
}

export function providerBindingFromConfig(config = {}) {
  const connectionMode = resolveConnectionMode(config);
  return {
    version: PROVIDER_BINDING_VERSION,
    connectionMode,
    textProvider: connectionMode === "codex" ? "deepseek" : (config.textProvider || "minimax"),
    imageProvider: connectionMode === "codex" ? CODEX_IMAGE_PROVIDER : IMAGE2_PROVIDER
  };
}

export function upgradeSavedProviderBinding(saved = {}) {
  const binding = providerBindingFromConfig(saved);
  return {
    ...saved,
    providerBindingVersion: PROVIDER_BINDING_VERSION,
    connectionMode: binding.connectionMode,
    textProvider: binding.textProvider,
    imageProvider: binding.imageProvider
  };
}

export function imageProviderForRun(run = {}, currentConfig = {}) {
  const snapshottedProvider = run.providerBinding?.imageProvider;
  if (snapshottedProvider === CODEX_IMAGE_PROVIDER || snapshottedProvider === IMAGE2_PROVIDER) {
    return snapshottedProvider;
  }
  return providerBindingFromConfig(currentConfig).imageProvider;
}

export function connectionModeForRun(run = {}, currentConfig = {}) {
  return imageProviderForRun(run, currentConfig) === CODEX_IMAGE_PROVIDER ? "codex" : "api";
}
