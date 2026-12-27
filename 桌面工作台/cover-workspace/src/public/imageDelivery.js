const INLINE_IMAGE_PATTERN = /^(data:image\/|blob:)/i;
const GENERATED_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"]);
const MAX_GENERATED_IMAGE_BYTES = 32 * 1024 * 1024;

export function generatedImageDataBlob(source) {
  const value = String(source || "").trim();
  if (!value.toLowerCase().startsWith("data:")) return null;

  const match = value.match(/^data:([^;,]+);base64,([\s\S]+)$/i);
  const incomingType = String(match?.[1] || "").toLowerCase();
  if (!match || !GENERATED_IMAGE_MIME_TYPES.has(incomingType)) {
    throw new Error("生成图片的数据格式无效，无法保存。");
  }

  const encoded = match[2].replace(/\s/g, "");
  if (!encoded || encoded.length > Math.ceil(MAX_GENERATED_IMAGE_BYTES / 3) * 4 + 4) {
    throw new Error(encoded ? "生成图片超过 32MB，无法保存。" : "生成图片内容为空。");
  }

  let binary;
  try {
    binary = atob(encoded);
  } catch {
    throw new Error("生成图片的数据已损坏，无法保存。");
  }
  if (!binary.length || binary.length > MAX_GENERATED_IMAGE_BYTES) {
    throw new Error(binary.length ? "生成图片超过 32MB，无法保存。" : "生成图片内容为空。");
  }

  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const contentType = incomingType === "image/jpg" ? "image/jpeg" : incomingType;
  return new Blob([bytes], { type: contentType });
}

export function generatedImageSource(source, runId) {
  const value = String(source || "").trim();
  if (!value || value.startsWith("/") || INLINE_IMAGE_PATTERN.test(value)) return value;
  if (!/^https?:\/\//i.test(value) || !runId) return "";
  return `/api/runs/${encodeURIComponent(runId)}/image-source?url=${encodeURIComponent(value)}`;
}

export function generatedImageFileName(index = 0, contentType = "image/png") {
  const normalizedType = String(contentType || "").toLowerCase().split(";", 1)[0].trim();
  const extension = normalizedType === "image/jpeg"
    ? "jpg"
    : normalizedType === "image/webp"
      ? "webp"
      : normalizedType === "image/gif"
        ? "gif"
        : "png";
  return `封面图片-${Number(index) + 1}.${extension}`;
}

export function generatedImageDownloadUrl(source, runId, index = 0) {
  const localSource = generatedImageSource(source, runId);
  if (!localSource.startsWith("/api/runs/")) return localSource;
  const separator = localSource.includes("?") ? "&" : "?";
  return `${localSource}${separator}download=1&filename=${encodeURIComponent(generatedImageFileName(index))}`;
}
