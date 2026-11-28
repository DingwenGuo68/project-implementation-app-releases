import fs from "node:fs/promises";
const source = JSON.parse(
  await fs.readFile("data-model/reference/数据结构定义_v0.6.0.json", "utf8"),
);
const presets = JSON.parse(
  await fs.readFile("data-model/reference/system-presets.json", "utf8"),
);
const schema = {
  tables: source.tables.map((t) => ({
    key: t.key,
    sheet: t.sheet,
    id_key: t.id_key,
    form_fields: t.form_fields,
    fields: t.fields.map(({ key, label, type, options, required }) => ({
      key,
      label,
      type,
      options,
      required,
    })),
  })),
  seeds: source.seed_records.tasks.map(
    ({ task_id, wbs, name, parent_id, major_no, node_type }) => ({
      task_id,
      wbs,
      name,
      parent_id,
      major_no,
      node_type,
    }),
  ),
  presets: presets.items.map(({ preset_key, name }) => ({ preset_key, name })),
};
const extension = JSON.parse(
  await fs.readFile(
    "data-model/reference/device-workflow-extension.json",
    "utf8",
  ),
);
for (const table of schema.tables) {
  for (const field of extension.fields[table.key] || []) {
    if (!table.fields.some((f) => f.key === field.key))
      table.fields.push(field);
  }
  for (const field of table.fields) {
    Object.assign(field,extension.overrides?.[`${table.key}.${field.key}`]||{});
    field.label =
      extension.labels?.[`${table.key}.${field.key}`] || field.label;
    const options = extension.options[`${table.key}.${field.key}`];
    if (options)
      field.options = [...new Set([...(field.options || []), ...options])];
  }
}
schema.extension = extension.version;
await fs.writeFile("src/schema.json", JSON.stringify(schema));
console.log(
  "UI schema contains all field labels; source evidence stays in reference documents.",
);
