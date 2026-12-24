export const theme = {
  name: "blood-oath",
  type: "dark" as const,
  colors: { "editor.background": "#120d0d", "editor.foreground": "#ece4d8" },
  settings: [
    { settings: { foreground: "#ece4d8" } },
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#857a71" } },
    { scope: ["keyword", "storage", "keyword.control", "storage.type", "storage.modifier"], settings: { foreground: "#ff5a6b" } },
    { scope: ["keyword.operator", "punctuation"], settings: { foreground: "#a89d92" } },
    { scope: ["string", "string.quoted"], settings: { foreground: "#e3b98a" } },
    { scope: ["constant", "constant.numeric", "constant.language"], settings: { foreground: "#f0937a" } },
    { scope: ["entity.name.type", "support.type", "entity.name.namespace", "support.class"], settings: { foreground: "#f3cfc4" } },
    { scope: ["entity.name.function", "support.function"], settings: { foreground: "#ffffff" } },
    { scope: ["variable", "variable.other"], settings: { foreground: "#ece4d8" } },
  ],
}
