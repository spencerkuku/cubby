// Which files get the in-browser document viewer. Shared by the Worker and the viewer page.

export type PreviewKind = "docx" | "sheet" | "pptx" | "text";

const BY_EXT: Record<string, PreviewKind> = {
  docx: "docx",
  xlsx: "sheet", xlsm: "sheet", xls: "sheet", ods: "sheet", csv: "sheet", tsv: "sheet",
  pptx: "pptx",
};

const TEXT_EXT = new Set(
  "txt md markdown log json jsonc xml yaml yml toml ini conf cfg env csv tsv html htm svg css scss js mjs cjs ts tsx jsx py rb go rs java kt swift c h cpp hpp cs php sh bash zsh sql lua r pl dart vue diff patch".split(" "),
);

/** Largest file the viewer will load (it is parsed in the visitor's browser). */
export const PREVIEW_MAX: Record<PreviewKind, number> = {
  docx: 40 * 1024 * 1024,
  sheet: 25 * 1024 * 1024,
  pptx: 60 * 1024 * 1024,
  text: 5 * 1024 * 1024,
};

export function extensionOf(filename: string | null | undefined): string {
  const name = filename ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The viewer kind for a file, or null if the browser should get the raw file. */
export function previewKind(filename: string | null | undefined, contentType: string | null | undefined): PreviewKind | null {
  const ext = extensionOf(filename);
  if (BY_EXT[ext]) return BY_EXT[ext]!;
  if (TEXT_EXT.has(ext)) return "text";
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (type === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "pptx";
  if (type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" || type === "application/vnd.ms-excel" || type === "text/csv") {
    return "sheet";
  }
  if (type.startsWith("text/") || type === "application/json" || type === "application/xml") return "text";
  return null;
}

/** previewKind, but only when the file is small enough to preview. */
export function previewableKind(filename: string | null | undefined, contentType: string | null | undefined, size: number | null | undefined) {
  const kind = previewKind(filename, contentType);
  return kind && (size ?? Infinity) <= PREVIEW_MAX[kind] ? kind : null;
}
